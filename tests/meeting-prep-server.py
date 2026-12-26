"""A local-only calendar and project for the meeting-prep browser test."""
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
    (tasks.PROJECTS / "misc.yaml").write_text(yaml.safe_dump(project), encoding="utf-8")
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

    def simulate_work(req):
        result = work_editor(req)
        if req.get("action") == "allow":
            work_ahead.tick(tasks.GEN / "work-ahead.json", nullcontext, tasks.work_ahead_snapshot,
                            lambda a:True, lambda:True,
                            run=lambda job:"Search and Sort are ready. <b>Check the filter</b>")
            return work_editor({"action":"read"})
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
