# Contributing

Thank you for your interest in DayShirube. Bug reports, questions and small pull requests are welcome. English or Japanese is fine.

## Issues

- **Bugs**: tell us your OS, the app version (`VERSION` or the version shown at the bottom left of the screen), what you did, and what happened. Remove personal data (names, task titles, paths) from screenshots and logs.
- **Ideas**: describe the problem you want to solve first, then the change you have in mind.
- **Security problems**: do not open an issue. Follow [SECURITY.md](SECURITY.md).

## Pull requests

Please open an issue first for anything larger than a small fix, so we can agree on the direction.

1. Keep the change small and focused on one thing.
2. Follow the code layout in [docs/code-structure.md](docs/code-structure.md): screen features go in `app/js/features/` or `app/js/views/`, and new server-side features go in a new `tools/<name>.py` instead of growing large files.
3. Keep the app and personal data apart. Do not put real names, company names, e-mail addresses, personal paths (`/Users/<name>`) or URLs in code, docs or tests. Use made-up examples such as "Tanaka-san", `PROJ-123` or `~/projects/personal`.
4. If you change how the app works (data, rules, skills or screens), update the matching document under `docs/` and add a one-line entry to `changelog.d/` (`YYYY-MM-DD-<short-name>.md`, starting with `- `). Do not edit `CHANGELOG.md` directly.
5. Run the tests before you push:

   ```bash
   python3 -m unittest discover -s tests -p "test_*.py"
   ```

   Browser tests (`tests/*.browser.cjs`) use Playwright's Chromium; see "ブラウザテスト" in [docs/code-structure.md](docs/code-structure.md).

Most documents and code comments are in Japanese. You may write in English; we will help with the Japanese side.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
