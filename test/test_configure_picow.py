import importlib.util, json, os, pty, stat, sys, tempfile, threading, unittest, io, contextlib
spec = importlib.util.spec_from_file_location('cp', os.path.join(os.path.dirname(__file__), '..', 'scripts', 'configure-picow.py'))
cp = importlib.util.module_from_spec(spec); spec.loader.exec_module(cp)
PW = 'sup3r-secret-pw'; KEY = 'K' * 40

def run(*args, env=None):
    out, err = io.StringIO(), io.StringIO()
    old = dict(os.environ); os.environ.update(env or {})
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            rc = cp.main(['--non-interactive', *args])
    finally:
        os.environ.clear(); os.environ.update(old)
    return rc, out.getvalue(), err.getvalue()

class T(unittest.TestCase):
    def test_defaults_and_redaction(self):
        d = tempfile.mkdtemp(); o = os.path.join(d, 'c.json')
        rc, out, err = run('--ssid', 'Home', '--wifi-password-env', 'WP', '--api-key-env', 'AK', '--out', o, env={'WP': PW, 'AK': KEY})
        self.assertEqual(rc, 0, err)
        self.assertNotIn(PW, out + err); self.assertNotIn(KEY, out + err); self.assertIn('[REDACTED]', out)
        b = json.load(open(o)); self.assertEqual(b['frontend']['url'], 'http://192.0.2.10:8787'); self.assertEqual(b['network'], {'mode': 'dhcp'}); self.assertIsNone(b['vlan'])
        self.assertEqual(b['api_key'], KEY); self.assertEqual(b['wifi']['password'], PW)
        if os.name == 'posix': self.assertEqual(stat.S_IMODE(os.stat(o).st_mode), 0o600)
        self.assertIn('plain http', out)
    def test_no_key_omitted(self):
        rc, out, _ = run('--ssid', 'Open', '--dry-run'); self.assertEqual(rc, 0); self.assertIn('"api_key": null', out); self.assertIn('auth is OFF', out)
    def test_url_forms(self):
        self.assertEqual(cp.parse_frontend('192.0.2.5:9000')['url'], 'http://192.0.2.5:9000')
        self.assertEqual(cp.parse_frontend('https://portal.example.lan')['port'], 443)
        for bad in ['ftp://x', 'http://u:p@x', 'http://x/path', 'http://x:99999', 'http://[::1]:80', 'http://bad_host']:
            with self.assertRaises(cp.Bad, msg=bad): cp.parse_frontend(bad)
    def test_static_ok_and_bad(self):
        n = cp.check_network('static', '198.51.100.50', '255.255.255.0', None, '198.51.100.1', '198.51.100.1,1.1.1.1'); self.assertEqual((n['prefix'], n['gateway']), (24, '198.51.100.1'))
        for args in [('static', '198.51.100.50', None, None, '203.0.113.1', '1.1.1.1'), ('static', '300.1.1.1', None, '24', '1.1.1.1', '1.1.1.1'), ('static', '198.51.100.0', None, '24', '198.51.100.1', '1.1.1.1'),
                     ('static', '198.51.100.5', None, '24', '198.51.100.1', ''), ('dhcp', '1.2.3.4', None, None, None, None), ('static', '198.51.100.5', None, '24', '198.51.100.5', '1.1.1.1')]:
            with self.assertRaises(cp.Bad, msg=str(args)): cp.check_network(*args)
    def test_vlan_wifi_key(self):
        self.assertIsNone(cp.check_vlan('')); self.assertEqual(cp.check_vlan('30'), 30)
        for v in ['0', '4095', 'x']:
            with self.assertRaises(cp.Bad): cp.check_vlan(v)
        for s, p in [('', 'x' * 8), ('a' * 33, 'x' * 8), ('ok', 'short')]:
            with self.assertRaises(cp.Bad): cp.check_wifi(s, p)
        self.assertEqual(cp.check_wifi('ok', '')['security'], 'open')
        with self.assertRaises(cp.Bad): cp.check_key('short')
    def test_vlan_note_and_errors_exit_2(self):
        rc, out, _ = run('--ssid', 'x', '--vlan', '30', '--dry-run'); self.assertEqual(rc, 0); self.assertIn('802.1Q', out)
        rc, _, err = run('--ssid', 'x', '--vlan', '5000', '--dry-run'); self.assertEqual(rc, 2); self.assertIn('VLAN', err)
    def test_stage_atomic_and_symlink(self):
        d = tempfile.mkdtemp(); b, _ = cp.build(cp.argparse.Namespace(frontend_url=None, api_key=None, api_key_env=None, api_key_file=None, ssid='s', wifi_password='', wifi_password_env=None, wifi_password_file=None, ip_mode='dhcp', ip=None, netmask=None, prefix=None, gateway=None, dns=None, vlan=None), lambda *a, **k: '')
        t = cp.stage(b, d); self.assertTrue(os.path.exists(t))
        with self.assertRaises(cp.Bad): cp.stage(b, os.path.join(d, 'missing'))
        if os.name == 'posix':
            os.unlink(t); os.symlink('/etc/hostname', t)
            with self.assertRaises(cp.Bad): cp.stage(b, d)
    def test_push_serial_fake_device(self):
        master, slave = pty.openpty(); name = os.ttyname(slave); got = []
        def dev():
            buf = b''
            while len(got) < 2:
                buf += os.read(master, 256)
                while b'\n' in buf:
                    l, buf = buf.split(b'\n', 1); got.append(l.decode().strip()); os.write(master, b'[cfg] wifi saved (ssid len 4)\r\n' if l.startswith(b'WIFI') else b'[cfg] host set\r\n')
        th = threading.Thread(target=dev, daemon=True); th.start()
        b, _ = cp.build(cp.argparse.Namespace(frontend_url='192.0.2.10:8787', api_key=None, api_key_env=None, api_key_file=None, ssid='Home', wifi_password=PW, wifi_password_env=None, wifi_password_file=None, ip_mode='dhcp', ip=None, netmask=None, prefix=None, gateway=None, dns=None, vlan=None), lambda *a, **k: '')
        res = cp.push_serial(b, name); th.join(3)
        self.assertEqual(got, [f'WIFI Home|{PW}', 'HOST 192.0.2.10 8787']); self.assertNotIn(PW, ' '.join(res))
    def _fake(self, expect):
        master, slave = pty.openpty(); got = []
        def dev():
            buf = b''
            while len(got) < expect:
                buf += os.read(master, 256)
                while b'\n' in buf:
                    l, buf = buf.split(b'\n', 1); got.append(l.decode().strip())
                    os.write(master, (b'[cfg] api key cleared\r\n' if l == b'APIKEY CLEAR' else b'[cfg] api key saved (fp 1a2b3c4d)\r\n' if l.startswith(b'APIKEY') else b'[cfg] wifi saved (ssid len 4)\r\n' if l.startswith(b'WIFI') else b'[cfg] host set\r\n'))
        th = threading.Thread(target=dev, daemon=True); th.start(); return os.ttyname(slave), got, th
    def test_push_serial_api_key_and_clear_and_hostname(self):
        ns = dict(frontend_url='portal.example.lan:8787', api_key=KEY, api_key_env=None, api_key_file=None, ssid='Home', wifi_password=PW, wifi_password_env=None, wifi_password_file=None, ip_mode='dhcp', ip=None, netmask=None, prefix=None, gateway=None, dns=None, vlan=None)
        b, _ = cp.build(cp.argparse.Namespace(**ns), lambda *a, **k: '')
        name, got, th = self._fake(3); res = cp.push_serial(b, name); th.join(3)
        self.assertEqual(got, [f'WIFI Home|{PW}', 'HOST portal.example.lan 8787', f'APIKEY {KEY}'])   # hostnames are accepted now; key sent as APIKEY
        self.assertNotIn(KEY, ' '.join(res)); self.assertNotIn(PW, ' '.join(res)); self.assertIn('APIKEY [REDACTED]', ' '.join(res))
        ns['api_key'] = None; b, _ = cp.build(cp.argparse.Namespace(**ns), lambda *a, **k: '')
        name, got, th = self._fake(3); res = cp.push_serial(b, name, clear_key=True); th.join(3)
        self.assertEqual(got[-1], 'APIKEY CLEAR')
    def test_push_serial_rejects_overlong_host(self):
        b, _ = cp.build(cp.argparse.Namespace(frontend_url='192.0.2.10:8787', api_key=None, api_key_env=None, api_key_file=None, ssid='Home', wifi_password=PW, wifi_password_env=None, wifi_password_file=None, ip_mode='dhcp', ip=None, netmask=None, prefix=None, gateway=None, dns=None, vlan=None), lambda *a, **k: '')
        b['frontend']['host'] = 'a' * 64 + '.example'
        with self.assertRaises(cp.Bad): cp.push_serial(b, '/dev/null')
if __name__ == '__main__': unittest.main()
