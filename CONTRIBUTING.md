# Contributing

Thanks for helping. Keep changes small and focused.

* Node 18+; no required runtime dependencies (`sharp` stays optional). Avoid adding dependencies.
* Run before opening a PR: the `node --check` loop and tests listed in `README.md`, plus `python3 -I test/test_configure_picow.py`.
* Add a test for new behavior; tests must use scratch directories and never touch real `data/`, `dumps/`, `profiles/`.
* **Never commit** secrets, `.env`, Wi-Fi credentials, API keys, real NFC dumps, copyrighted artwork, or local backup files. Use documentation addresses (`192.0.2.x`, `198.51.100.x`, `203.0.113.x`) and `example.*` hostnames in docs and tests.
* Security-sensitive changes (auth, uploads, zip/image handling, pairing) need a note in `CHANGELOG.md`.
* By contributing you agree your work is licensed under the project's MIT license.
