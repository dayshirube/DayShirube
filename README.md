# DayShirube — a work cockpit you run with an AI secretary

> English | [日本語](README.ja.md)
> Version: see [VERSION](VERSION) · Changes: [CHANGELOG.md](CHANGELOG.md) · License: [MIT](LICENSE)

DayShirube is a personal work cockpit that runs on your own PC. Tasks, the daily plan, notes, meeting minutes, weekly reports, documents and your AI chats all live in one local web app. An AI agent (Claude Code, Codex, Antigravity or DayShirube AI) acts as your secretary: it plans tomorrow at the end of the day, checks the plan with you in the morning, and keeps the records up to date.

| | |
|---|---|
| Who it is for | People who juggle several projects, deadlines and recurring meetings, and want "what to do today" decided every day |
| How it works | Everything is stored as plain files (YAML and Markdown) in a folder you own. The AI and the screen read and write the same files, so a new chat session picks up where the last one left off |
| Where it runs | Your PC (macOS, Windows, WSL/Linux). The screen is served on `http://localhost:8765/` and only accepts local connections |
| Development name | Bridge (folder names and commands use `bridge`) |

> [!NOTE]
> **Status: public preview.** The app was written in Japanese first. You can switch the screen and the AI's replies to English (Language on the setup screen or in Settings); the detailed docs under `docs/` are still Japanese. Issues and questions in English are welcome.

## Quick start

DayShirube keeps the app (this repository) separate from your data (a *workspace* folder), so updating the app never touches your data.

| Way to use it | Cost | AI | Account |
|---|---|---|---|
| Local only | Free | None, or your own Claude Code / Codex / Antigravity subscription | Not needed |
| DayShirube AI / Cloud | Paid plan with a free trial (opening soon) | No AI subscription needed; use it from your phone | Created from Settings → Account |

1. Clone this repository, e.g. `git clone https://github.com/dayshirube/DayShirube.git ~/projects/dayshirube`.
2. Start it:
   - **macOS**: double-click `DayShirube.command`. It creates a workspace at `~/DayShirube` and opens the setup screen. If macOS blocks it the first time, allow it in System Settings → Privacy & Security.
   - **Linux** (experimental): run `python3 tools/first_run.py` in this folder.
   - **Windows**: run `DayShirube-Setup.exe` on Windows 11 x64 when the installer is available on [Releases](https://github.com/dayshirube/DayShirube/releases). See [Start on Windows](docs/commands.md#windows-単体で始める) for the portable ZIP and WSL instructions.
   - **With Claude Code**: run `claude` in this folder and type `/setup`. It asks about your working hours, recurring meetings, projects and people, then creates the workspace.
3. From then on, use the screen at `http://localhost:8765/`, or start your AI agent **in the workspace folder**.

A signed and notarized macOS app (DMG) will be published on the Releases page.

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

## Your data

| Location | Contents | Git |
|---|---|---|
| App (this repository) | `app/` `tools/` `skills/` `rules/` `docs/` `template/` | Public. Replaced as a whole on update |
| Workspace (yours) | `data/` `minutes/` `CLAUDE.md` `extensions/` `skills/` | Stays on your PC (auto-committed locally). Never published |

- Nothing leaves your PC unless you connect an AI agent or DayShirube Cloud. What each AI receives is shown in the app (Settings → AI and data).
- You can add your own screens (`extensions/`, see [docs/extensions.md](docs/extensions.md)) and your own skills without changing the app.

## Documentation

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
