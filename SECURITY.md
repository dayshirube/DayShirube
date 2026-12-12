# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** (private vulnerability reporting). Only the maintainers can see the report.

You can also email [security@dayshirube.com](mailto:security@dayshirube.com).

Please include:

- what is affected (the local app, a pack, or DayShirube Cloud) and the version (`VERSION` or the version shown in the app)
- steps to reproduce, and what an attacker could do
- whether the issue is already public

We aim to acknowledge a report within 3 business days and will keep you updated until it is fixed. Japanese or English is fine.

## Scope

| In scope | Out of scope |
|---|---|
| This repository (the local app, `tools/`, `app/`, skills) | Third-party AI services (Claude, Codex, OpenAI, etc.) themselves |
| Packs in the [official catalog](https://github.com/dayshirube/packs) | Packs from other catalogs |
| DayShirube Cloud (`app.dayshirube.com`) | Denial-of-service or load testing against DayShirube Cloud |

Please test only against your own accounts and data. Do not access other people's data, and stop and report as soon as you find a problem.

## Supported versions

Only the latest release receives security fixes. Update the app before reporting if you can.
