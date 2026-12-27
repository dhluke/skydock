# Third-party notices

SkyDock's own code is under the MIT license (see `LICENSE`). **License check:** all code in this repository is original or MIT-compatible and no GPL/AGPL code is included. The only copyleft component is libvips (LGPL-3.0-or-later), an unmodified, dynamically loaded, optional npm dependency that is not bundled, which is compatible with MIT distribution of SkyDock. MIT is therefore appropriate for `LICENSE`. Binary release assets carry their own component licences (below) and are not covered by the MIT grant alone.

Components used or redistributed:

| Component | Use | License |
|---|---|---|
| [Node.js](https://nodejs.org) | runtime (not bundled) | MIT |
| [sharp](https://github.com/lovell/sharp) 0.35.x and libvips | optional image normalization (npm optional dependency, not bundled) | Apache-2.0 (sharp); LGPL-3.0-or-later (libvips, dynamically linked prebuilt binaries via npm) |
| [Raspberry Pi Pico SDK](https://github.com/raspberrypi/pico-sdk) | inside the prebuilt `.uf2` only | BSD-3-Clause |
| [lwIP](https://savannah.nongnu.org/projects/lwip/) | inside the prebuilt `.uf2` only | BSD-3-Clause |
| [TinyUSB](https://github.com/hathach/tinyusb) | inside the prebuilt `.uf2` only | MIT |
| Infineon CYW43 Wi-Fi firmware blob / driver | inside the prebuilt `.uf2` only | Infineon Permissive Binary License (the licence text ships with the release) |
| `flash_nuke.uf2` (Raspberry Pi `pico-examples`) | release asset, unmodified | BSD-3-Clause |
| `node:22-alpine` image | base of the included `Dockerfile`, Compose and Swarm examples (not bundled) | Node.js MIT; Alpine and its packages, see image licenses |

**Protocol and format references.** The NFC dump handling (block layout, checksum/key derivation constants such as the vendor copyright string used as key material in `profiles.js`) follows publicly documented, community-reverse-engineered Skylanders NFC format information, implemented independently here for interoperability with figures you own. Catalog data (`public/library.json`, `public/figure-meta.json`) contains factual figure names/ids/elements only. Skylanders, Portal of Power and character names are trademarks of their owners; no game assets are included.

Full license texts for the components above are available from their upstream projects.
