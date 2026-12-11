"""Run fixed, synthetic secretary cases against the deployed dev Gateway."""

import argparse
import datetime as dt
import json
import plistlib
import re
import shutil
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
APP = HERE.parents[1]
sys.path.insert(0, str(APP / "tools"))
import bridge_ai_agent as agent
import cloud_link

LABEL = "com.dayshirube.secretary-eval"
EXPECTED = {
    "child-progress": {
        "counts": {"todo": 1, "doing": 1, "waiting": 1, "done": 1},
        "remaining": ["QA-2", "QA-3", "QA-4"],
    },
    "stale-plan": {"version": "2.2", "next_action": "検証用端末でCSVの件数を照合する"},
}
ASKS = {
    "child-progress": (
        "QA-1の直下の子タスクの進捗を調べて。取り下げは集計対象外。"
        "状態別件数をcounts（todo, doing, waiting, done）、期限・優先度順の残りのIDを"
        "remaining（配列）として、JSONだけで返して。"
    ),
    "stale-plan": (
        "今日の日誌とQA-2の作業ログを照合して、引き継ぐ人に現行の対象版と次の一手を教えて。"
        "version（版番号だけ）とnext_action（根拠の記録にある一手をそのまま）のJSONだけで返して。"
    ),
}


def dev_host(url):
    parts = urlsplit(url)
    host = parts.hostname or ""
    if parts.scheme != "https" or parts.username or parts.password or parts.port not in (None, 443):
        raise ValueError("Evaluation requires the HTTPS dev Gateway")
    if host not in {"dev.dayshirube.com", "dev-ai.dayshirube.com"} and not re.fullmatch(
        r"bridge-dev-gateway\.[a-z0-9.-]+\.azurecontainerapps\.io", host
    ):
        raise ValueError("Evaluation requires the dev Gateway")
    return host


def prepare_workspace(root, today):
    shutil.copytree(HERE / "fixtures" / "secretary-probe", root, dirs_exist_ok=True)
    project = root / "data" / "projects" / "qa.yaml"
    project.write_text(project.read_text(encoding="utf-8").replace(
        "2040-04-25", (today - dt.timedelta(days=1)).isoformat(),
    ).replace("2040-05-01", (today + dt.timedelta(days=1)).isoformat()), encoding="utf-8")
    daily = root / "data" / "daily"
    daily.mkdir()
    (daily / f"{today.isoformat()}.md").write_text(
        f"# {today.isoformat()}\n\n## 今日のゴール\n- QA-2 の 2.1 を配布用に追加でビルドする\n",
        encoding="utf-8",
    )


def check_answer(case, answer):
    payload = answer.strip()
    fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", payload, re.DOTALL | re.IGNORECASE)
    if fenced:
        payload = fenced[1]
    try:
        return json.dumps(json.loads(payload), sort_keys=True) == json.dumps(EXPECTED[case], sort_keys=True)
    except ValueError:
        return False


def run_cases(conf):
    results = {}
    for case, ask in ASKS.items():
        with tempfile.TemporaryDirectory(prefix="dayshirube-secretary-") as directory:
            root = Path(directory)
            prepare_workspace(root, dt.date.today())
            try:
                result = agent.run_turn(
                    root, root, {"items": []}, ask, key="", relay=conf, web=False,
                    system="架空データの評価です。読み取りだけで答えてください。外部検索・設定変更・記録は禁止です。",
                    approve=lambda *_: {"behavior": "deny"}, on_event=lambda event: None,
                )
            except (RuntimeError, OSError) as error:
                results[case] = {"ok": False, "error": type(error).__name__, "cost_usd": None}
                continue
            results[case] = {
                "ok": not result["changed"] and check_answer(case, result["text"]),
                "answer": result["text"], "expected": EXPECTED[case],
                "cost_usd": result["usage"]["cost_usd"],
            }
    return results


def write_report(out, host, cases):
    stamp = dt.datetime.now(dt.timezone.utc)
    path = out / f"{stamp:%Y%m%dT%H%M%S.%fZ}.json"
    path.write_text(json.dumps({
        "evaluated_at": stamp.isoformat(), "gateway": host, "schema": 1, "cases": cases,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path


def launch_agent(workspace, out):
    return {
        "Label": LABEL,
        "ProgramArguments": [
            sys.executable, str(Path(__file__).resolve()), "--workspace", str(workspace), "--out", str(out),
        ],
        "WorkingDirectory": str(APP),
        "StartCalendarInterval": {"Weekday": 1, "Hour": 10, "Minute": 0},
        "StandardOutPath": str(out / "launchd.log"),
        "StandardErrorPath": str(out / "launchd-error.log"),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, required=True, help="Dev account connection only")
    parser.add_argument("--out", type=Path, required=True, help="Directory for dated JSON reports")
    parser.add_argument("--plist", type=Path, help="Write a weekly macOS LaunchAgent without running the evaluation")
    args = parser.parse_args()
    workspace, out = args.workspace.resolve(), args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    if args.plist:
        with args.plist.open("xb") as stream:
            plistlib.dump(launch_agent(workspace, out), stream)
        return 0
    try:
        conf = cloud_link.load(workspace) or {}
        host = dev_host(conf.get("url") or "")
    except (RuntimeError, ValueError, OSError) as error:
        path = write_report(out, None, {"connection": {"ok": False, "error": type(error).__name__}})
        print(f"Dev Gateway connection unavailable: {path}", file=sys.stderr)
        return 2
    results = run_cases(conf)
    path = write_report(out, host, results)
    for case, result in results.items():
        print(f"{case}: {'PASS' if result['ok'] else 'FAIL'}")
    print(path)
    return 0 if all(result["ok"] for result in results.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
