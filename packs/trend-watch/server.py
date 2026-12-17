"""Daily Trends helpers run only on an explicit CLI request."""


def trend_watch_cli(argv) -> int:
    import shutil

    action = argv[2] if len(argv) > 2 else ""
    scripts = {"check": "check.cjs", "voice": "voice.cjs", "study": "study.py",
               "deep": "deep.py", "commons": "commons.py"}
    if action not in scripts:
        print("Usage: tasks.py trends {check|voice|study|deep|commons} ...")
        return 0 if action in ("", "-h", "--help") else 2
    script = APP / "packs" / "trend-watch" / "skills" / "trend" / scripts[action]
    if action in ("check", "voice", "deep") and not shutil.which("node"):
        print("号の検査・感想の集計・深掘りには Node.js が必要です。保存済みの号はそのまま読めます。", file=sys.stderr)
        return 1
    executable = "node" if script.suffix == ".cjs" else sys.executable
    return subprocess.run([executable, str(script), *argv[3:]], cwd=ROOT,
                          env={**os.environ, "BRIDGE_HOME": str(ROOT), "PYTHONUTF8": "1"}).returncode


pack_register("trend-watch", cli={"trends": trend_watch_cli})
