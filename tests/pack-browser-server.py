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


if __name__ == "__main__":
    os.environ["BRIDGE_AUTORELOAD"] = "0"
    with patch.object(activity, "days_activity", no_activity):
        sys.exit(tasks.main(sys.argv))
