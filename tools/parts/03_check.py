# tasks.py の一部: データの整合性チェック（tasks.py check）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- チェック ----------
def check() -> int:
    import personal_schedule

    errors = []
    try:
        personal_schedule.load(DATA)
    except (ValueError, OSError, yaml.YAMLError) as error:
        errors.append(f"personal_schedule.yaml: {error}")
    pids = {p["id"] for p in load_projects()}
    for f in load_folders():
        if f.get("project") not in pids and not (is_doc_folder(f) and not f.get("project")):
            errors.append(f"folders: 不明な大枠 {f.get('project')}")
        if "within" in f and (not is_doc_folder(f) or f["within"] not in COMMON_DIRS):
            errors.append(f"folders: within は資料庫の共通フォルダ名を指定 {f.get('name') or Path(f['path']).name}")
        if not Path(f["path"]).is_dir() and not pcsync_on():   # 2台以上で使うときは、この PC に無いフォルダがあってよい（PC 間の同期）
            errors.append(f"folders: フォルダが存在しない {f['path']}")
    try:
        profile = load_profile()
        groups = list((profile.get("weekly_meetings") or {}).items())
        groups += [("mon", profile.get("every_weekday")), ("mon", profile.get("biweekly_meetings"))]
        for b in profile.get("biweekly_meetings") or []:
            to_date(b["anchor"])
        for wk, ms in groups:
            if wk not in WEEKDAYS:
                errors.append(f"profile: 不明な曜日 {wk}")
            for m in ms or []:
                try:
                    s, e = m["time"].split("-"); hm(s); hm(e)
                except Exception:
                    errors.append(f"profile: 会議時刻の形式が不正 {m}")
        for h in profile.get("holidays") or []:
            to_date(h)
        if profile.get("week_end") and profile["week_end"] not in WEEKDAYS:
            errors.append(f"profile: week_end が不正 {profile['week_end']}（mon〜sun）")
        known_p = {person_key(x.get("name", "")) for x in load_people()}
        for d in (dt.date(2026, 1, 5) + dt.timedelta(days=i) for i in range(14)):  # 2週間ぶん＝全ての固定会議
            for m in meetings_for(profile, d):
                for n in m.get("report_to") or []:
                    msg = f"profile: 会議「{m.get('title')}」の report_to「{n}」が people.yaml に未登録"
                    if person_key(n) not in known_p and msg not in errors:
                        errors.append(msg)
    except Exception as e:
        errors.append(f"profile.yaml: {e}")

    seen = set()
    for p in load_projects():
        f = p["_file"]
        for k in ("id", "prefix", "name"):
            if not p.get(k):
                errors.append(f"{f}: {k} がない")
        for t in p["tasks"]:
            tid = t.get("id")
            if not tid:
                errors.append(f"{f}: id のないタスク {t.get('title')}")
                continue
            if tid in seen:
                errors.append(f"{f}: タスクID重複 {tid}")
            seen.add(tid)
            if t.get("status") not in STATUSES:
                errors.append(f"{f}:{tid} status 不正 {t.get('status')}")
            if t.get("priority") and t["priority"] not in PRIORITIES:
                errors.append(f"{f}:{tid} priority 不正 {t['priority']}")
            if t.get("kind") and t["kind"] not in KINDS:
                errors.append(f"{f}:{tid} kind 不正 {t['kind']}")
            ms = t.get("milestones")
            if ms is not None and not isinstance(ms, list):
                errors.append(f"{f}:{tid} milestones はリストにする")
            for m in ms or [] if isinstance(ms, list) else []:
                if not isinstance(m, dict) or not m.get("date") or not m.get("title"):
                    errors.append(f"{f}:{tid} milestones の要素は {{date, title, done}} にする: {m}")
                    continue
                try:
                    to_date(m["date"])
                except Exception:
                    errors.append(f"{f}:{tid} milestones の日付形式が不正 {m.get('date')}")
            if t.get("resume_note") is not None and not isinstance(t["resume_note"], str):
                errors.append(f"{f}:{tid} resume_note は文字列にする")
            try:
                _num(t.get("estimate_orig_h"))
            except Exception:
                errors.append(f"{f}:{tid} estimate_orig_h は数値にする")
            if t.get("due_type") not in (None, "target"):
                errors.append(f"{f}:{tid} due_type は target か省略（省略は約束の期限）")
            if t.get("unplanned") not in (None, True, False):
                errors.append(f"{f}:{tid} unplanned は true / false にする")
            if t.get("next_up") not in (None, True, False):
                errors.append(f"{f}:{tid} next_up は true / false にする")
            if t.get("inbox") not in (None, True, False):
                errors.append(f"{f}:{tid} inbox は true / false にする")
            for k in ("due", "start", "last_touched", "waiting_since", "last_nudged"):
                try:
                    to_date(t.get(k))
                except Exception:
                    errors.append(f"{f}:{tid} {k} の日付形式が不正 {t.get(k)}")
    warnings = []
    for h in folder_health():
        miss = [lab for _, lab in FOLDER_CORE if not h.get(lab.lower())] if h["role"] == "作業" else []
        if miss and Path(h["path"]).is_dir():
            warnings.append(f"folders: {h['name']} に入口の資料が無い: {', '.join(miss)}（README=目的・構成 / CHANGELOG=変更履歴 / CLAUDE=作業ルール / AGENTS=Codex など向けの入口 / STATUS=画面用の状況。docs/folder-standard.md）")
        if h.get("loose"):
            warnings.append(f"folders: {h['name']} の1階層目にファイルがある: {', '.join(h['loose'][:6])}{' ほか' if len(h['loose']) > 6 else ''}（1階層目は入口だけ。作った資料は docs/、受け取った資料は refs/ へ。docs/folder-standard.md）")
        if h["own"]:
            names = ", ".join(f"{d}/ → {LEGACY_DIRS[d]}/" if d in LEGACY_DIRS else f"{d}/" for d in h["own"])
            warnings.append(f"folders: {h['name']} の最上位に共通名以外のフォルダ: {names}（用途に合う共通フォルダの下へ。固定パスは folders.yaml の allow に記載。docs/folder-standard.md）")
    for f in work_folders():
        sp = Path(f["path"]) / "STATUS.yaml"
        if not sp.is_file():
            continue
        try:
            st = yaml.safe_load(sp.read_text(encoding="utf-8")) or {}
        except Exception as ex:
            errors.append(f"folders: {f.get('name') or f['path']} の STATUS.yaml が読めない: {ex}")
            continue
        miss = [k for k in STATUS_KEYS if k not in st]
        if miss:
            warnings.append(f"folders: {f.get('name') or f['path']} の STATUS.yaml に項目が無い: {', '.join(miss)}（空でも置く。artifacts=成果物 / sources=原本の場所 / extra=固有の値。docs/folder-standard.md）")
    ids = [i.get("id") for i in launcher_items()]
    for i in launcher_items():
        if i.get("kind") not in LAUNCH_KINDS or not i.get("target") or not i.get("id") or not i.get("title"):
            errors.append(f"launcher: 項目の kind / target / id / title が不正 {i.get('id') or i.get('title')}")
    if len(ids) != len(set(ids)):
        errors.append("launcher: id が重複している")
    for i in launcher_items():
        for x in i.get("projects") or []:
            if x not in pids:
                errors.append(f"launcher: {i.get('id')} の projects に不明な大枠 {x}")
    # 作業リンク（file://）の先が存在するか。フォルダの再編・改名で切れたものを拾う。
    # 別の PC のパス（/Users/… ・C:\\Users\\…）は、この PC のパスに読み替えてから確かめる（tools/pcsync.py の local_path）。
    # 読み替えても無いものは「この PC に無い」としてまとめる（その PC にだけあるフォルダ。リンク切れとは限らない）
    elsewhere: list[str] = []
    def _dead(owner: str, url: str) -> bool:
        if not isinstance(url, str) or not url.startswith("file://"):
            return False
        raw = str(to_linux_path(url.split("#")[0]))
        if Path(raw).exists():
            return False
        here = local_path(raw)
        if here != raw:
            if not Path(here).exists():
                elsewhere.append(owner)
            return False
        return True
    for pr in load_projects():
        for l in pr.get("links") or []:
            if _dead(pr["id"], l.get("url")):
                warnings.append(f"{pr['id']}: 大枠のリンク切れ「{l.get('title')}」")
        for t in pr.get("tasks") or []:
            for l in t.get("links") or []:
                if _dead(t["id"], l.get("url")):
                    warnings.append(f"{t['id']}: リンク切れ「{l.get('title')}」（フォルダの移動・改名後は、リンクを直す）")
    if elsewhere:
        names = "、".join(dict.fromkeys(elsewhere))
        warnings.append(f"別の PC のリンク {len(elsewhere)} 件は、この PC に無い場所を指しています（{names}）。"
                        "この PC でも使うなら、そのフォルダを置くか data/local.yaml の paths で場所を読み替える")
    idx = task_index(load_projects())
    for tid, t in idx.items():
        par = t.get("parent")
        if not par:
            continue
        if par == tid or par not in idx:
            errors.append(f"{tid}: parent が不正（存在しないID・自分自身） {par}")
            continue
        seen_chain, cur = {tid}, par
        while cur:
            if cur in seen_chain:
                errors.append(f"{tid}: parent が循環している"); break
            seen_chain.add(cur); cur = (idx.get(cur) or {}).get("parent")
        if idx[par].get("status") in ("done", "dropped") and t.get("status") not in ("done", "dropped"):
            warnings.append(f"{tid}: 親 {par} が完了・中止なのに、子が未完了")
    try:
        people = load_people()
        known = {person_key(x.get("name", "")) for x in people}
        if len(known) != len(people):
            errors.append("people.yaml: name が重複している")
        for p in load_projects():
            refs = [(f"{p['_file']}:members", n) for n in p.get("members") or []]
            refs += [(f"{p['_file']}:report_to", n) for n in p.get("report_to") or []]
            refs += [(f"{p['_file']}:{t.get('id')}", n) for t in p["tasks"] for n in t.get("people") or []]
            for where, n in refs:
                if person_key(n) not in known:
                    warnings.append(f"{where} の「{n}」が people.yaml に未登録")
    except Exception as e:
        errors.append(f"people.yaml: {e}")
    for fn in pack_hooks("check"):   # 入っているパックの点検（Jira など。packs/<id>/server.py）
        try:
            fn(errors, warnings)
        except Exception as e:
            errors.append(f"パックの点検: {e}")
    try:
        seen_r = set()
        for r in load_recurring():
            where = f"recurring.yaml:{r.get('id') or '?'}"
            if not r.get("id") or r["id"] in seen_r:
                errors.append(f"{where} id が無い・重複")
            seen_r.add(r.get("id"))
            if r.get("project") not in pids:
                errors.append(f"{where} 不明な大枠 {r.get('project')}")
            if not str(r.get("title") or "").strip():
                errors.append(f"{where} title が空")
            if r.get("rule") == "monthly":
                if not isinstance(r.get("day"), int) or not 1 <= r["day"] <= 31:
                    errors.append(f"{where} monthly は day（1〜31）が要る")
            elif r.get("rule") == "weekly":
                if r.get("weekday") not in WEEKDAYS:
                    errors.append(f"{where} weekly は weekday（mon〜sun）が要る")
            else:
                errors.append(f"{where} rule 不正 {r.get('rule')}（monthly / weekly）")
            for k in ("last_generated", "until"):
                to_date(r.get(k))
            for n in r.get("people") or []:
                if person_key(n) not in known:
                    warnings.append(f"{where} の「{n}」が people.yaml に未登録")
    except Exception as e:
        errors.append(f"recurring.yaml: {e}")
    try:
        warnings += [f"計画: {w}" for w in plan_drift(dt.date.today(), dt.datetime.now().strftime("%H:%M"))]
    except Exception as e:
        warnings.append(f"計画: 食い違いを調べられなかった（{e}）")
    if (sp := pcsync_problem()):
        warnings.append(f"同期: {sp}")
    if errors:
        print("NG"); print("\n".join(f"- {e}" for e in errors)); return 1
    print("OK")
    if warnings:
        print("警告（未登録のメンバーは people.yaml に追加。親子の不整合は状態を見直す）:")
        print("\n".join(f"- {w}" for w in warnings))
    return 0


def next_id(project_id: str) -> str:
    for p in load_projects():
        if p.get("id") == project_id:
            if shared := task_sync_next_id(project_id):
                return shared
            nums = [int(str(t["id"]).split("-")[-1]) for t in p["tasks"]
                    if str(t.get("id", "")).split("-")[-1].isdigit()]
            return f"{p['prefix']}-{max(nums, default=0) + 1}"
    raise SystemExit(f"project not found: {project_id}")
