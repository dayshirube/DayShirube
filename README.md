# DayShirube — a work cockpit you run with an AI secretary

> English | [日本語](README.ja.md)
> Version: see [VERSION](VERSION) · Changes: [CHANGELOG.md](CHANGELOG.md) · License: [MIT](LICENSE)

**Turn the Claude Code or Codex you already use into your work secretary.** It remembers your calendar, tasks and decisions, and plans tomorrow for you. The local app is free.

DayShirube is a personal work cockpit that runs on your own PC. Tasks, the daily plan, notes, meeting minutes, weekly reports, documents and your AI chats all live in one local web app. An AI agent (Claude Code, Codex, Antigravity or DayShirube AI) acts as your secretary: it plans tomorrow at the end of the day, checks the plan with you in the morning, and keeps the records up to date.

**Stop switching between apps.** If something is missing, ask the AI to build it; if something doesn't fit, have it reshaped. Most of your work ends up happening in DayShirube.

[Download DayShirube](https://dayshirube.com/download.html) · [Quick start](#quick-start)

[![Watch the 40-second intro video of DayShirube](docs/images/readme-en/intro-video.jpg)](https://dayshirube.com/#video)

**Watch the 40-second intro** (opens the video on dayshirube.com).

![Today screen showing daily goals, the current work block and upcoming deadlines](docs/images/readme-en/today.png)

The **Today** screen shows what you planned, what to work on now, and which deadlines are coming up.

| | |
|---|---|
| Who it is for | People who already use Claude Code or Codex on their PC, juggle several projects, deadlines and recurring meetings, and want "what to do today" decided every day |
| How it works | Everything is stored as plain files (YAML and Markdown) in a folder you own. The AI and the screen read and write the same files, so a new chat session picks up where the last one left off. What a request needs is sent to the AI you choose |
| Where it runs | Your PC (macOS, Windows, WSL/Linux). The screen is served on `http://localhost:8765/` and only accepts local connections |
| Development name | Bridge (folder names and commands use `bridge`) |

> [!NOTE]
> **Status: public preview.** The app was written in Japanese first. You can switch the screen and the AI's replies to English (Language on the setup screen or in Settings); the detailed docs under `docs/` are still Japanese. Issues and questions in English are welcome.

## Quick start

DayShirube keeps the app (this repository) separate from your data (a *workspace* folder), so updating the app never touches your data.

[Paid plans](https://dayshirube.com/ja/pricing) are available to residents of Japan aged 18 or older. Cloud connects your phone to your PC. To use DayShirube AI, choose AI + Cloud or AI Plus + Cloud. To switch plans, open the plan page from **Settings → Account** and schedule the change for your next renewal.

| Way to use it | Cost | AI | Account |
|---|---|---|---|
| Local only | Free | None, or your own Claude Code / Codex / Antigravity subscription | Not needed |
| DayShirube AI / Cloud | Paid plan. DayShirube AI has no free trial at launch. | Plans that include DayShirube AI let you use it on your PC or phone. | Created from Settings → Account |

1. Download the Mac app from the [official download page](https://dayshirube.com/download.html) or [GitHub Releases](https://github.com/dayshirube/DayShirube/releases).
2. Install and open DayShirube.
   - **Mac (Apple silicon and Intel)** — Open the signed and notarized DMG, drag DayShirube to Applications, then open it from Applications. Python is bundled.
   - **Windows 11 x64** — The stable installer is in development. Older unsigned previews are experimental and are not part of the current release.
3. Follow **Getting started** to set up your work hours and projects. On your PC, connect an AI service you already subscribe to, or go to **Settings → Account** to choose a paid plan that includes DayShirube AI. You can also skip AI setup and use DayShirube locally without an account. To reopen the app, open it from Applications.

![First-launch welcome screen with a Start setup button](docs/images/readme-en/start.png)

Select **Start setup**, then choose your display language. It also sets the language for chat replies and voice input.

For other ways to start, see the [installation and command guide (Japanese)](docs/commands.md#インストールと初回セットアップ), including the Windows ZIP and WSL options. When running from source, clone this repository and use `DayShirube.command` on Mac or `python3 tools/first_run.py` on experimental Linux. You can also run `claude` in the repository and type `/setup` for guided workspace setup.

Requirements when running from source: Python 3.10+ and Git. Node.js is only needed for development.

## A day with DayShirube

```mermaid
flowchart LR
    A["Morning: /morning<br/>check the plan"] --> B["Work<br/>tasks · notes · chats"]
    B --> C["End of day: /review<br/>update tasks, plan the next day"]
    C --> A
```

| When | Say | What the AI does |
|---|---|---|
| End of day | `/review` | Reviews the day, updates tasks, and builds the next working day's goals and timetable |
| Morning | `/morning` | Shows the plan made last night, asks once about changes, re-plans if needed |
| Anytime | `/task` or just talk | "Add a task to project X, due 11/20" → registered as is |
| Before a meeting | `/meeting` | One page of what to report, ask, decide and chase |
| After a meeting | `/memo` | Turns meeting notes into minutes and tasks |
| Weekly | `/weekly` | Weekly report and a Keep/Problem/Try retrospective |

## Screens

Chat (talk to several AI agents side by side), Today (timetable and focus), Calendar, Board (kanban), People, Notes and minutes, Documents, Launcher, AI agents, Settings, plus optional **packs** (small apps such as a focus timer, reading log or trip planner) from the [official pack catalog](https://github.com/dayshirube/packs). See [docs/screens.md](docs/screens.md) (Japanese).

![Task board with four columns for to-do, in progress, waiting and done](docs/images/readme-en/board.png)

The **Board** shows each task’s status, deadline and next action.

## Your data

| Location | Contents | Git |
|---|---|---|
| App (this repository) | `app/` `tools/` `skills/` `rules/` `docs/` `template/` | Public. Replaced as a whole on update |
| Workspace (yours) | `data/` `minutes/` `CLAUDE.md` `extensions/` `skills/` | Stays on your PC (auto-committed locally). Never published |

- Your data stays on your PC unless you connect a service such as an AI agent or DayShirube Cloud. The app also makes a few connections by itself, such as update checks. Settings → Network lists every destination and can hold the automatic ones back.
- You can add your own screens (`extensions/`, see [docs/extensions.md](docs/extensions.md)) and your own skills without changing the app.

## Documentation

[Browse all documentation by topic](docs/README.md) (Japanese)

| Topic | Document (Japanese) |
|---|---|
| Concept (layers, goals, principles) | [docs/concept.md](docs/concept.md) |
| Screens and operations | [docs/screens.md](docs/screens.md) |
| Data layout and task fields | [docs/data.md](docs/data.md) |
| Server, commands and backup | [docs/commands.md](docs/commands.md) |
| Code structure | [docs/code-structure.md](docs/code-structure.md) |
| Releases and updates | [docs/release.md](docs/release.md) |

## Contributing, security and license

- Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md).
- Security issues: please report privately as described in [SECURITY.md](SECURITY.md). Do not open a public issue.
- License: [MIT](LICENSE). Third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
