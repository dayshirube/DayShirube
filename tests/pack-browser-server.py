"""パックのブラウザテスト用サーバー。ワークスペースは各テストが用意する。"""
import os
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import activity
import tasks


def no_activity(days, *_args, **_kwargs):
    """パックの試験データに、実際の AI セッションの履歴を混ぜない。"""
    return {day: [] for day in days}


def refuse_own_workspace():
    """Tests install packs, write settings and make themes: never serve the workspace someone works in."""
    home = os.environ.get("BRIDGE_HOME")
    config = Path.home() / ".config/bridge/home"
    own = config.read_text(encoding="utf-8").strip() if config.is_file() else ""
    if not home or own and Path(home).resolve() == Path(own).expanduser().resolve():
        sys.exit("pack-browser-server: set BRIDGE_HOME to a throwaway workspace, not your own")


if __name__ == "__main__":
    refuse_own_workspace()
    os.environ["BRIDGE_AUTORELOAD"] = "0"
    tasks.plan_draft_loop = lambda *args: None   # a plan drafted while a test runs opens Today on the phone in the morning only
    with patch.object(activity, "days_activity", no_activity):
        sys.exit(tasks.main(sys.argv))
