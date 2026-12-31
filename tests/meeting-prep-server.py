"""A local-only calendar and project for the meeting-prep browser test."""
import json
import os
import shutil
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

import yaml

core = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as directory:
    root = Path(directory)
    ws = root / "workspace"
    shutil.copytree(core / "template/workspace", ws)
    os.environ.update(HOME=str(root), BRIDGE_HOME=str(ws), BRIDGE_AUTORELOAD="0")
    sys.path.insert(0, str(core / "tools"))
    import activity
    import update_notice
    import tasks

    if os.environ.get("PREP_LANGUAGE") == "en":
        ui = tasks.DATA / "ui.yaml"
        ui.write_text(ui.read_text().replace("language: ja", "language: en"))
    profile = tasks.load_profile()
    profile["schedule_exceptions"] = [dict(date=str(date.today()+timedelta(days=1)),
                                          time="15:00-15:10", title="Product review")]
    (tasks.DATA / "profile.yaml").write_text(yaml.safe_dump(profile), encoding="utf-8")
    project = tasks.load_projects()[0]
    project.pop("_file")
    if os.environ.get("PREP_LANGUAGE") == "en":
        project["name"] = "Product"
    project["tasks"] = [dict(id=f"MISC-{i}", title=title, priority="mid", status="done", last_touched=str(date.today()))
                        for i, title in enumerate(("Search", "Filter", "Sort"), 1)]
    english = os.environ.get("PREP_LANGUAGE") == "en"
    project["tasks"].extend([
        dict(id="MISC-4", title="Check stock" if english else "在庫数を確認する", priority="mid",
             status="todo", due=str(date.today()+timedelta(days=1))),
        dict(id="MISC-5", title="Prepare product demo" if english else "新商品の実演を準備する",
             priority="high", status="doing", last_touched=str(date.today())),
    ])
    (tasks.PROJECTS / "misc.yaml").write_text(yaml.safe_dump(project), encoding="utf-8")
    if "--multi-project" in sys.argv:
        import account
        account.work_jobs = account.watch_projects = lambda ws: True
        second = dict(project, id="west", name="West", prefix="WEST",
                      tasks=[dict(id="WEST-1", title="West demo", status="todo", priority="mid")])
        (tasks.PROJECTS / "west.yaml").write_text(yaml.safe_dump(second), encoding="utf-8")
        # A work folder with more documents than one screen of the picker shows.
        shop = root.resolve() / "shop"
        (shop / "plans").mkdir(parents=True)
        for i in range(105):
            (shop / f"draft-{i:03}.md").write_text("Draft", encoding="utf-8")
        poster = shop / "plans/poster.md"
        poster.write_text("# Poster (in use)\nPlease reply by May 10" if english else
                          "# 掲示（使用中）\n5月10日までに返信してください", encoding="utf-8")
        os.utime(poster, (1, 1))
        (tasks.DATA / "folders.yaml").write_text(yaml.safe_dump(
            dict(folders=[dict(path=str(shop), name="Shop", project="west")])), encoding="utf-8")
    activity.days_activity = lambda days, *a, **kw: {day: [] for day in days}
    update_notice.latest_release = lambda *a: None
    # Simulate the advance check while the fixture already holds the editor lock.
    from contextlib import nullcontext
    from datetime import datetime
    import meeting_ahead
    original = tasks.meeting_editor

    def editor(req):
        result = original(req)
        if req.get("action") == "schedule" and req["lead"] == 1440:
            at = datetime.combine(date.today()+timedelta(days=1), datetime.min.time()).replace(hour=14)
            meeting_ahead.tick(tasks.GEN / "meeting-ahead.json", nullcontext, tasks.meeting_snapshot,
                               lambda a:True, lambda:True, clock=lambda:at,
                               run=lambda *a:'{"ideas":[{"index":0,"question":"Can I change the order?"}]}')
            return original({"action":"read"})
        return result

    import work_ahead
    work_editor = tasks.work_ahead_editor

    docs = tasks.DATA / "docs"
    docs.mkdir(exist_ok=True)
    (docs / "demo.md").write_text("# Product demo survey\n\n1. Comments?\n" if english else
                                   "# 新商品デモのアンケート\n\n1. 感想は？\n", encoding="utf-8")

    (docs / "counts.md").write_text("People invited: 12")
    # Records that disagree. Their wording must not match the source searches of the other tests.
    (docs / "decided.md").write_text("# Decided on May 1\nReplies close on May 8" if english else
                                     "# 5月1日の決定\n返信の締切は5月8日", encoding="utf-8")
    (docs / "request.md").write_text("# Letter (in use)\nPlease reply by May 10" if english else
                                     "# お願いの手紙（使用中）\n5月10日までに返信してください", encoding="utf-8")
    (docs / "long.md").write_text("a" * 16001)
    import work_office
    (docs / "survey.xlsx").write_bytes(work_office.create(".xlsx", "Topic\tRating\nDemo\t4"))

    (docs / "feedback.docx").write_bytes(work_office.create(".docx", "More time for practice" if english else "体験時間を増やしたい"))
    (docs / "agenda.pptx").write_bytes(work_office.create(".pptx", "# Demo\nTrial" if english else "# 実演\n体験"))

    media = os.environ.get("PREP_MEDIA") == "1"
    if media:
        from work_media_samples import make_media
        make_media(docs)

    def simulate_model(job):
        if job.rule["kind"] == "execution":
            if job.source["payload"].get("document"):
                document = job.source["payload"]["document"]
                original = document["original"]
                sources = job.source["payload"].get("sources")
                if sources:
                    assert document == dict(mode="new", format="Word", original="")
                    expected = ["Word", "Excel", "PowerPoint"]
                    if not media and job.source["payload"]["instructions"] == "Product team":
                        expected.append("Markdown")
                        assert "invited: 12" in sources[-1]["text"]
                    if media:
                        expected.extend(["PDF", "PNG"])
                        assert all("2026" in item["text"] for item in sources[3:])
                    assert [item["format"] for item in sources] == expected
                    assert "S1.B2:n\t4" in sources[1]["text"]
                    if not job.source["payload"]["instructions"]:
                        return json.dumps(dict(state="needs_input", output="",
                                               remaining="Who will read it?" if english else "読者は誰ですか？"))
                    text = ("# Demo report\nRating: 4 [2]. Allow more time for practice [1][3]." if english else
                            "# 実演レポート\n評価は4です [2]。体験時間を増やす案があります [1][3]。")
                    if media:
                        text += "\nSurvey 2026 [4][5]"
                    return json.dumps(dict(state="delivered",output=text,remaining=""))
                if document["format"] in ("Excel", "Word", "PowerPoint"):
                    output = ("Topic\tQuestion\tRating\nDemo\tWhat stood out?\t5\nTrial\tWhat would you try?\t4" if english else
                              "テーマ\t質問\t評価\n実演\t印象に残った点は？\t5\n体験\t試してみたい機能は？\t4")
                    if document["mode"] == "edit":
                        output = original.replace("S1.B2:n\t4","S1.B2:n\t5")
                    elif document["format"] != "Excel":
                        output = "# Product demo\nSurvey results\n# Next steps\nCollect feedback"
                    return json.dumps(dict(state="delivered", output=output, remaining=""))
                if job.source["payload"]["document"]["mode"] == "new":
                    assert not original
                    if not job.source["payload"]["instructions"]:
                        return json.dumps(dict(state="needs_input", output="",
                                               remaining="Who attended?" if english else "実演の参加者は？"))
                else:
                    assert "感想は" in original or "Comments" in original
                output = ("# Product demo survey\n\n1. What stood out to you?\n2. Which feature would you try?" if english else
                          "# 新商品デモのアンケート\n\n1. 実演で印象に残った点は何ですか？\n2. どの機能を試したいですか？")
                return json.dumps(dict(state="delivered", output=output, remaining=""))
            if not job.source["payload"]["instructions"]:
                return json.dumps(dict(state="needs_input", output="",
                                       remaining="Who attended?" if english else "実演の参加者を教えてください。"))
            return json.dumps(dict(state="handoff",
                                   output="Product demo survey\n\n1. What stood out to you?\n2. Which feature would you like to try?\n3. What could we explain better?" if english else
                                          "新商品デモのアンケート\n\n1. 最も印象に残った点は何ですか？\n2. 試してみたい機能はありますか？\n3. もっと説明がほしかった点を教えてください。",
                                   remaining="Send the survey to attendees and collect their replies." if english else
                                             "参加者にアンケートを配布し、回答を集めてください。"))
        if job.rule["kind"] == "compare":
            records = job.source["sources"]
            if "finding" in job.source:
                assert any("実演" in t["title"] or "demo" in t["title"] for t in job.source["tasks"])
                return json.dumps(dict(verdict="new", task=None, reason=
                    "The notes are final and the letter is in use. No registered task covers this change." if english else
                    "決定メモは確定した記録で、手紙は使用中です。同じ修正のタスクはありません。"))
            return json.dumps(dict(
                settled=dict(source=1, quote=records[0]["text"].splitlines()[-1]),
                stale=dict(source=2, quote=records[1]["text"].splitlines()[-1]),
                title="Change the reply date to May 8" if english else "手紙の締切を5月8日に直す",
                why="The notes say May 8, the letter says May 10. Late answers would miss the report." if english else
                    "決定メモは5月8日、手紙は5月10日です。このままだと集計に間に合わない回答が出ます。"))
        if job.rule["kind"] == "idea":
            return json.dumps(dict(pick=1, kind="checklist",
                                   title="Collect feedback after the demo" if english else "実演後の感想を集める",
                                   why="Early feedback can reveal what to improve in the next demo." if english else
                                       "実演の直後に感想を聞くと、次回の実演で改善する点を見つけられます。",
                                   draft="• Prepare two questions.\n• Choose how to collect answers." if english else
                                         "・印象に残った点と分かりにくかった点を聞く。\n・回答を集める方法を決める。"))
        if job.rule["kind"] != "discover":
            return "Search and Sort are ready. <b>Check the filter</b>"
        return json.dumps(dict(pick=2, kind="checklist",
                               why="Checking the demo setup now gives you time to fix problems." if english else
                                   "実演に必要なものを先にそろえると、不足があっても準備中に対応できます。",
                               draft="• Check the demo unit and power supply.\n• Rehearse the main steps.\n• Prepare a backup." if english else
                                     "・実演用の商品と電源を確認する。\n・見せたい操作を順番に試す。\n・動かないときに見せる資料を用意する。"))

    def simulate_search(agent, payload, prompt, **options):
        if "sources" in payload:
            assert options["max_chars"] >= 20000
            assert all(set(item) == {"number", "format", "text"} for item in payload["sources"])
            if payload["instructions"] == "Offline test":
                return None
            if "candidates" in payload:
                assert len(payload["candidates"]) == 1
                candidate = payload["candidates"][0]
                assert candidate["number"] == 4 and candidate["format"] == "Markdown"
                if "invited: 12" in candidate["text"]:
                    return json.dumps(dict(use=[4], gaps=[]))
                return json.dumps(dict(use=[4], gaps=[
                    dict(need="Attendance" if english else "実演の参加者数",
                         why="Needed for the rate" if english else "回答率の計算に必要です。", terms=[])]))
            if payload["instructions"] == "Product team" and not media:
                return json.dumps(dict(gaps=[dict(need="Invitations", why="Denominator", terms=["invited"])]))
            if (not payload["sources"] or payload["instructions"] == "Product team"
                    or any(item["format"] == "Markdown" for item in payload["sources"])):
                return json.dumps(dict(gaps=[]))
            return json.dumps(dict(gaps=[
                dict(need="Original survey questions" if english else "アンケートの質問原文",
                     why="Check what the rating refers to before interpreting it." if english else
                         "評価の数字が何への回答かを確かめるためです。",
                     terms=["demo"]),
                dict(need="Attendance count" if english else "実演の参加者数",
                     why="Needed to calculate the response rate." if english else "回答率を計算するために必要です。",
                     terms=["attendance"])
            ]))
        assert agent == "codex" and set(payload) == {"task", "material", "instructions"}
        if payload["instructions"] == "Offline test":
            return None
        return json.dumps(dict(terms=["Rating", "Trial" if english else "体験"]))

    def simulate_cloud(stage, given, turn):
        if stage == "check":
            return dict(answer=dict(verdict="new", task=None, reason=
                "No registered task covers this change." if english else "同じ修正のタスクはありません。"))
        quote = [r["text"].splitlines()[-1] for r in given["records"]]
        return dict(answer=dict(
            settled=dict(source=1, quote=quote[0]), stale=dict(source=2, quote=quote[1]),
            title="Change the reply date on the poster to May 8" if english else "掲示の締切を5月8日に直す",
            why="The notes say May 8, the poster May 10." if english else "決定メモは5月8日、掲示は5月10日です。"))

    tasks._watch_over_cloud = simulate_cloud

    import autonomy
    autonomy.generate = simulate_search
    tasks._chat_has_slot = lambda agent: True

    def simulate_work(req):
        result = work_editor(req)
        if req.get("action") in ("allow", "execute"):
            work_ahead.tick(tasks.GEN / "work-ahead.json", nullcontext, tasks.work_ahead_snapshot,
                            lambda a:True, lambda:True,
                            run=simulate_model)
            return result if req["action"] == "execute" else work_editor({"action":"read"})
        return result

    tasks.work_ahead_editor = simulate_work
    tasks.meeting_editor = editor
    tasks.meeting_ahead_loop = lambda *a: None
    tasks.plan_notify_loop = lambda: None
    tasks.plan_draft_loop = lambda *a: None
    tasks.refresh_icons = lambda **kw: {}
    tasks._claude_bin = lambda: None
    tasks.build_app()
    tasks.serve(int(os.environ.get("FIXTURE_PORT") or 8976))
