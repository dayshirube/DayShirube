"""Select current decisions and likely source lines, without sending the request or editing documents."""
from __future__ import annotations

import re
from pathlib import Path
import unicodedata

import decision_ledger
import work_job


def terms(text):
    tokens = re.findall(r"[a-z0-9]+(?:[-.][a-z0-9]+)*|[一-龥ぁ-んァ-ヶー]+", unicodedata.normalize("NFKC", text).lower())
    return {part for token in tokens for part in
            ([token] if token.isascii() else [token[i:i+2] for i in range(len(token)-1)]) if len(part)>1 or part.isdigit()}


def evidence(ws, project, task, goal):
    desk = work_job.Desk(ws)
    query = terms(goal+" "+task["title"])
    candidates = []
    ledger = ws/"data/decisions.yaml"
    rows = decision_ledger.load(ws/"data") if ledger.is_file() and not ledger.is_symlink() and not ledger.parent.is_symlink() else []
    for row in decision_ledger.active(rows, project["id"]):
        text = work_job._hide(row["text"])
        score = len(query & terms(text)) + (100 if row.get("task") == task["id"] else 0)
        if score:
            candidates.append((score,str(row.get("date","")),row["id"],text))
    results = [dict(path="data/decisions.yaml",ref=key,date=when,text=text)
               for _,when,key,text in sorted(candidates,reverse=True)[:5]]
    matches = []
    if "data/docs" in desk.places and not (ws/"data").is_symlink() and not (ws/"data/docs").is_symlink():
        for path in desk._files("data/docs"):
            if path.is_symlink() or path.suffix.lower() not in (".md",".txt",".csv"):
                continue
            try:
                if path.stat().st_size>300000:
                    continue
                lines = work_job._hide(desk._text(path)).splitlines()
            except (OSError, ValueError):
                continue
            score, num, quote = max(((len(query & terms(line[:500])) + (50 if task["id"] in line else 0),
                                      i,line[:360]) for i,line in enumerate(lines,1)),default=(0,0,""))
            if score>=min(2,len(query)) and score:
                matches.append((score,desk._name(path),num,quote))
    results.extend(dict(path=path,ref=str(n),text=work_job._hide(line))
                   for _,path,n,line in sorted(matches,reverse=True)[:5])
    return results


def review(goal, output):
    """Point out literal gaps per requested line. A matching word is not proof of completion."""
    lines = [(i, s, terms(s)) for i, s in enumerate(output.splitlines(), 1) if s.strip()]
    checks = []
    for instruction in goal.splitlines():
        if not instruction.strip():
            continue
        wanted = terms(instruction)
        numbers = {n for n in wanted if n[0].isdigit()}
        labels = wanted - numbers
        best = max(lines, key=lambda row: len(wanted & row[2]), default=(0, "", set()))
        # Keep conflicting figures visible even if another paragraph already contains the requested figure.
        other = next((row for row in lines if numbers and labels and len(labels & row[2]) >= min(2, len(labels))
                      and numbers - row[2] and any(t[0].isdigit() for t in row[2])), None)
        idx, excerpt, actual = other or best
        overlap = len(wanted & actual)
        absent = sorted(numbers - actual)
        checks.append(dict(request=instruction, line=idx if overlap else None, text=excerpt[:400] if overlap else "",
                           missing=absent, uncertain=not overlap or bool(absent) or overlap*2 < len(wanted)))
    return checks


def prepare(ws: Path, project, task, req):
    goal,output = str(req.get("goal") or "").strip(), str(req.get("output") or "").strip()
    if not goal or len(goal)>3000 or len(output)>30000 or len(goal.splitlines())>40:
        raise ValueError("依頼を40行・3,000文字以内、成果物を30,000文字以内にしてください")
    if work_job._hide(goal)!=goal or work_job._hide(output)!=output:
        raise ValueError("秘密の値を除いてください")
    try:
        refs = evidence(ws,project,task,goal)
    except (ValueError, OSError, KeyError):
        refs = []
    return {"refs":refs,"checks":review(goal,output) if output else []}
