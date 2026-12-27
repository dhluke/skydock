#!/usr/bin/env python3
"""Pico W configurator for the Skylanders Portal. Python 3.8+, standard library only; Windows, macOS, Linux.

Builds a *validated device config bundle* (JSON). It never patches .uf2 bytes and never touches firmware.
Optional delivery (both explicit, both off by default):
  --stage-dir DIR      copy the bundle (atomic, 0600 where the OS supports it) to a mounted target, e.g. the Pico's filesystem drive
  --push-serial PORT   send Wi-Fi + backend host + API key to firmware in CONFIG mode over its USB serial console (needs `pip install pyserial`).
                       Sends WIFI, HOST and (when a key is set) APIKEY <key>; the key is never echoed back by the device. Static IP / VLAN are
                       set on the device through its SkyDock-Setup page (hold BOOTSEL ~3 s right after boot) and stay in the bundle only.
  --clear-api-key      with --push-serial: also send `APIKEY CLEAR` (device forgets its key; use after disabling auth on the server)
Normal users never need this script: flash skydock-picow.uf2 once, join the SkyDock-Setup Wi-Fi, and pair from Settings in the web UI.

Inputs (interactive prompts when run in a terminal and a value is missing; --non-interactive disables prompts):
  --frontend-url  http(s)://host[:port] | host[:port] | IPv4[:port]     (default http://192.0.2.10:8787)
  --api-key-env VAR | --api-key-file FILE | prompt   (optional; omit when API auth is off. --api-key VALUE works but leaks into shell history/ps)
  --ssid / --wifi-password-env VAR | --wifi-password-file FILE | prompt
  --ip-mode dhcp|static, with --ip --netmask (or --prefix) --gateway --dns (comma list)
  --vlan 1-4094   optional; 802.1Q tagging only works if the switch port/driver supports it (the Pico W's CYW43 Wi-Fi stack does not tag
                  frames itself, so the VLAN is normally enforced by the SSID-to-VLAN mapping on your access point). Skipped when unset.
Secrets (Wi-Fi password, API key) are written only to the bundle file and are always shown as [REDACTED].
"""
import argparse, getpass, ipaddress, json, os, re, stat, sys, tempfile, time
from urllib.parse import urlsplit

SCHEMA = 1
DEFAULT_URL = 'http://192.0.2.10:8787'
HOSTNAME_RE = re.compile(r'^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$')
MIN_KEY = 16


class Bad(ValueError):
    pass


def parse_frontend(raw):
    raw = (raw or '').strip() or DEFAULT_URL
    if '://' not in raw:
        raw = 'http://' + raw
    u = urlsplit(raw)
    if u.scheme not in ('http', 'https'):
        raise Bad('frontend URL must be http:// or https://')
    if u.username or u.password or u.query or u.fragment or u.path not in ('', '/'):
        raise Bad('frontend URL must be scheme://host[:port] only (no credentials, path, query or fragment)')
    host = u.hostname
    if not host:
        raise Bad('frontend URL has no host')
    try:
        ip = ipaddress.ip_address(host)
        if ip.version == 6:
            raise Bad('IPv6 is not supported by the Pico W firmware; use an IPv4 address or hostname')
    except ValueError:
        if not HOSTNAME_RE.match(host):
            raise Bad('invalid host name')
    try:
        port = u.port or (443 if u.scheme == 'https' else 80)
    except ValueError:
        raise Bad('invalid port')
    if not 1 <= port <= 65535:
        raise Bad('port must be 1-65535')
    return {'url': f'{u.scheme}://{host}' + ('' if port == (443 if u.scheme == 'https' else 80) else f':{port}'), 'scheme': u.scheme, 'host': host, 'port': port}


def check_wifi(ssid, pw):
    if not ssid:
        raise Bad('Wi-Fi SSID is required')
    if len(ssid.encode()) > 32:
        raise Bad('SSID is longer than 32 bytes')
    if any(ord(c) < 32 or ord(c) == 127 for c in ssid + (pw or '')):
        raise Bad('SSID / password must not contain control characters')
    if pw and not (8 <= len(pw.encode()) <= 63 or re.fullmatch(r'[0-9A-Fa-f]{64}', pw)):
        raise Bad('Wi-Fi password must be 8-63 characters (or empty for an open network)')
    return {'ssid': ssid, 'password': pw or '', 'security': 'wpa2-psk' if pw else 'open'}


def check_network(mode, ip, netmask, prefix, gateway, dns):
    if mode == 'dhcp':
        if any([ip, netmask, prefix, gateway, dns]):
            raise Bad('--ip/--netmask/--prefix/--gateway/--dns are only valid with --ip-mode static')
        return {'mode': 'dhcp'}
    if mode != 'static':
        raise Bad("ip-mode must be 'dhcp' or 'static'")
    if not ip:
        raise Bad('static mode needs --ip')
    if netmask and prefix:
        raise Bad('give --netmask or --prefix, not both')
    try:
        spec = f'{ip}/{netmask or prefix or "24"}'
        iface = ipaddress.IPv4Interface(spec)
        gw = ipaddress.IPv4Address(gateway) if gateway else None
        servers = [ipaddress.IPv4Address(d.strip()) for d in (dns or '').split(',') if d.strip()]
    except ipaddress.AddressValueError as e:
        raise Bad(f'invalid IPv4 value: {e}')
    except ValueError as e:
        raise Bad(f'invalid network value: {e}')
    net = iface.network
    if iface.ip in (net.network_address, net.broadcast_address) and net.prefixlen < 31:
        raise Bad('static IP is the network/broadcast address')
    if not gw:
        raise Bad('static mode needs --gateway')
    if gw not in net or gw == iface.ip:
        raise Bad('gateway must be inside the subnet and differ from the device IP')
    if not servers:
        raise Bad('static mode needs at least one --dns server')
    return {'mode': 'static', 'ip': str(iface.ip), 'netmask': str(net.netmask), 'prefix': net.prefixlen, 'gateway': str(gw), 'dns': [str(s) for s in servers[:3]]}


def check_vlan(v):
    if v in (None, ''):
        return None
    try:
        n = int(v)
    except ValueError:
        raise Bad('VLAN must be an integer 1-4094')
    if not 1 <= n <= 4094:
        raise Bad('VLAN must be 1-4094')
    return n


def check_key(k):
    if not k:
        return ''
    if len(k) < MIN_KEY or re.search(r'\s', k) or not k.isascii() or not k.isprintable():
        raise Bad(f'API key must be {MIN_KEY}+ printable ASCII characters without spaces')
    return k


def build(a, ask):
    fe = parse_frontend(a.frontend_url if a.frontend_url else ask('Front-UI URL or IP[:port]', DEFAULT_URL))
    key = check_key(a.api_key or read_secret(a.api_key_env, a.api_key_file) or ask('API key (leave empty if auth is off)', '', secret=True))
    ssid = a.ssid or ask('Wi-Fi SSID', '')
    pw = a.wifi_password if a.wifi_password is not None else read_secret(a.wifi_password_env, a.wifi_password_file)
    if pw is None:
        pw = ask('Wi-Fi password (empty = open network)', '', secret=True)
    wifi = check_wifi(ssid, pw)
    mode = a.ip_mode or ask('IP mode (dhcp/static)', 'dhcp').lower()
    if mode == 'static':
        ip = a.ip or ask('Static IP', ''); nm = a.netmask or (None if a.prefix else ask('Netmask or prefix (e.g. 255.255.255.0 or 24)', '24'))
        gw = a.gateway or ask('Gateway', ''); dns = a.dns or ask('DNS servers (comma separated)', gw)
        net = check_network('static', ip, nm if nm and '.' in nm else None, a.prefix or (nm if nm and '.' not in nm else None), gw, dns)
    else:
        net = check_network(mode, a.ip, a.netmask, a.prefix, a.gateway, a.dns)
    vlan = check_vlan(a.vlan if a.vlan is not None else ask('VLAN ID (optional, empty = none)', ''))
    notes = []
    if key and fe['scheme'] == 'http':
        notes.append('API key over plain http:// can be intercepted on a shared network; use only on a trusted LAN or via HTTPS.')
    if not key:
        notes.append('No API key: the bundle assumes API auth is OFF on the portal.')
    if vlan:
        notes.append(f'VLAN {vlan}: 802.1Q tagging depends on your switch/AP and driver support; the Pico W does not tag frames itself, so map the SSID to VLAN {vlan} on the access point.')
    if net['mode'] == 'static' and vlan is None:
        notes.append('Static IP without VLAN: make sure the address belongs to the network the SSID lands on.')
    notes.append('--push-serial applies Wi-Fi, backend host/port and the API key. Static IP and VLAN are set on the device via its SkyDock-Setup page (hold BOOTSEL ~3 s right after boot).')
    bundle = {'schema': SCHEMA, 'generated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'device': 'pico_w',
              'frontend': fe, 'api_key': key or None, 'wifi': wifi, 'network': net, 'vlan': vlan}
    return bundle, notes


def redacted(b):
    c = json.loads(json.dumps(b))
    if c.get('api_key'):
        c['api_key'] = '[REDACTED]'
    if c['wifi'].get('password'):
        c['wifi']['password'] = '[REDACTED]'
    return c


def write_private(path, text):
    """Atomic write, owner-only permissions (best effort on Windows)."""
    d = os.path.dirname(os.path.abspath(path)) or '.'
    if os.path.islink(path):
        raise Bad(f'refusing to write through a symlink: {path}')
    fd, tmp = tempfile.mkstemp(prefix='.picow-', suffix='.tmp', dir=d)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(text)
        try:
            os.chmod(tmp, stat.S_IRUSR | stat.S_IWUSR)
        except OSError:
            pass
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def stage(bundle, directory):
    d = os.path.abspath(directory)
    if not os.path.isdir(d):
        raise Bad(f'stage dir does not exist or is not a directory: {directory}')
    if os.path.islink(directory):
        raise Bad('stage dir must not be a symlink')
    target = os.path.join(d, 'portal-config.json')
    write_private(target, json.dumps(bundle, indent=2) + '\n')
    return target


def push_serial(bundle, port, clear_key=False):
    try:
        import serial  # type: ignore
    except ImportError:
        raise Bad('--push-serial needs pyserial: pip install pyserial')
    host = bundle['frontend']['host']
    if len(host) > 63:
        raise Bad('firmware HOST accepts at most 63 characters')
    if bundle['frontend']['scheme'] != 'http':
        raise Bad('current firmware speaks plain http only')
    w = bundle['wifi']
    if '|' in w['ssid']:
        raise Bad("SSID contains '|', which the firmware's WIFI command cannot carry")
    sent = []
    with serial.Serial(port, 115200, timeout=2, write_timeout=2) as s:
        cmds = [(f"WIFI {w['ssid']}|{w['password']}", 'WIFI (ssid, password [REDACTED])'), (f"HOST {host} {bundle['frontend']['port']}", f"HOST {host} {bundle['frontend']['port']}")]
        if bundle.get('api_key'):
            cmds.append((f"APIKEY {bundle['api_key']}", 'APIKEY [REDACTED]'))
        elif clear_key:
            cmds.append(('APIKEY CLEAR', 'APIKEY CLEAR'))
        for line, label in cmds:
            s.reset_input_buffer(); s.write((line + '\n').encode()); s.flush()
            t0, reply = time.time(), b''
            while time.time() - t0 < 4 and b'[cfg]' not in reply:
                reply += s.readline()
            msg = reply.decode('utf-8', 'replace').strip()
            for secret in (w['password'], bundle.get('api_key')):
                if secret:
                    msg = msg.replace(secret, '[REDACTED]')
            if 'saved' not in msg and 'host set' not in msg and 'cleared' not in msg:
                raise Bad(f'device did not confirm {label}: {msg or "no reply (is it in CONFIG mode?)"}')
            sent.append(f'{label} -> {msg}')
    return sent


def read_secret(env, path):
    if env:
        v = os.environ.get(env)
        if v is None:
            raise Bad(f'environment variable {env} is not set')
        return v
    if path:
        with open(path, encoding='utf-8') as f:
            return f.read().rstrip('\r\n')
    return None


def main(argv=None):
    ap = argparse.ArgumentParser(description='Validate Pico W settings and write a device config bundle.', formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument('--frontend-url'); ap.add_argument('--api-key', help='avoid: leaks via history/ps; prefer --api-key-env/--api-key-file/prompt')
    ap.add_argument('--api-key-env'); ap.add_argument('--api-key-file')
    ap.add_argument('--ssid'); ap.add_argument('--wifi-password', help='avoid: leaks via history/ps'); ap.add_argument('--wifi-password-env'); ap.add_argument('--wifi-password-file')
    ap.add_argument('--ip-mode', choices=['dhcp', 'static']); ap.add_argument('--ip'); ap.add_argument('--netmask'); ap.add_argument('--prefix'); ap.add_argument('--gateway'); ap.add_argument('--dns')
    ap.add_argument('--vlan'); ap.add_argument('--out', default='picow-config.json'); ap.add_argument('--stage-dir'); ap.add_argument('--push-serial', metavar='PORT')
    ap.add_argument('--clear-api-key', action='store_true'); ap.add_argument('--non-interactive', action='store_true'); ap.add_argument('--dry-run', action='store_true', help='validate and print the redacted bundle, write nothing')
    a = ap.parse_args(argv)
    interactive = sys.stdin.isatty() and not a.non_interactive

    def ask(prompt, default, secret=False):
        if not interactive:
            return default
        shown = f' [{default}]' if default and not secret else ''
        v = (getpass.getpass if secret else input)(f'{prompt}{shown}: ')
        return v if v != '' else default
    try:
        if a.api_key or a.wifi_password is not None:
            print('note: secrets on the command line can leak via shell history and process lists; prefer *-env, *-file or the prompt.', file=sys.stderr)
        bundle, notes = build(a, ask)
        print(json.dumps(redacted(bundle), indent=2))
        for n in notes:
            print('note:', n)
        if a.dry_run:
            print('dry run: nothing written'); return 0
        write_private(a.out, json.dumps(bundle, indent=2) + '\n'); print(f'wrote {a.out} (secrets inside; keep it private, never commit it)')
        if a.stage_dir:
            print('staged ->', stage(bundle, a.stage_dir))
        if a.push_serial:
            for line in push_serial(bundle, a.push_serial, a.clear_api_key):
                print('serial:', line)
        return 0
    except Bad as e:
        print('error:', e, file=sys.stderr); return 2
    except OSError as e:
        print('error:', e.strerror or e, file=sys.stderr); return 1


if __name__ == '__main__':
    sys.exit(main())
