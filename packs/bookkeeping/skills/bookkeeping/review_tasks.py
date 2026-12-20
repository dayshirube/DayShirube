"""Monthly follow-up. Project task logs are authoritative. The display cache holds IDs only."""
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
MONTH = re.compile(r"[1-9][0-9]{3}-(?:0[1-9]|1[0-2])")
KEY = re.compile(r"[0-9a-f]{24}")


def selection(values):
    selected = {}
    for value in values:
        key, token, *dates = value.split(":")
        if not KEY.fullmatch(key) or not KEY.fullmatch(token) or len(dates)>1 or key in selected:
            raise ValueError("点検番号が重複または不正です")
        due = dates[0] if dates else None
        if due and datetime.date.fromisoformat(due).isoformat()!=due:
            raise ValueError("期限を確認してください")
        selected[key]=(token,due)
    if len(selected)>30:
        raise ValueError("一度に選べるのは30件までです")
    return selected


def cache(ws, month, refs):
    folder = ws/"data/pack-store/bookkeeping/group-followup"
    if folder.resolve()!=folder:
        raise ValueError("点検記録の保存場所を確認してください")
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/(month+".json")
    record=json.loads(path.read_text(encoding="utf-8")) if path.exists() else dict(v=1,links={})
    if record.get("v")!=1 or not isinstance(record.get("links"),dict):
        raise ValueError("点検記録の版を確認してください")
    record["links"].update(refs)
    with tempfile.NamedTemporaryFile(mode="w",dir=folder,encoding="utf-8",delete=False) as f:
        json.dump(record,f,ensure_ascii=False)
    os.replace(f.name,path)


def run(ws, month, project, selected):
    sys.path.insert(0,str(ws/"tools"))
    import tasks
    import request_ids
    if tasks.ROOT.resolve()!=ws:
        raise ValueError("登録先のワークスペースが違います")
    with tasks.worklog_lock():
        projects=tasks.load_projects()
        if selected and project not in {p["id"] for p in projects}:
            raise ValueError("大枠を確認してください")
        check=subprocess.run(["node",str(HERE/"month-check.cjs"),month],capture_output=True,text=True,check=True)
        data=json.loads(check.stdout)
        current={x["id"]:x for x in data["issues"]}
        if not selected:
            for key,item in current.items():
                found=request_ids.find(projects,"bkcheck_"+key)
                if found:
                    item["task"]=found[1]["id"]
            return data
        missing=[key for key,(token,_) in selected.items() if key not in current or current[key]["token"]!=token]
        if missing:
            raise ValueError("解消済みまたは変更された項目があります。再点検し、選び直してください")
        out=[]
        for key,(_,due) in selected.items():
            issue=current[key]
            request="bkcheck_"+key
            found=request_ids.find(projects,request)
            if found:
                task_id=found[1]["id"]
            else:
                day=issue["when"]
                if not re.fullmatch(r"[0-9]{4}(?:-[0-9]{2}){0,2}",day):
                    raise ValueError("対象日を確認してください")
                # Never copy partner names, amounts, free text or documents into shared tasks.
                req=dict(action="add",project=project,request_id=request,priority="mid",due=due,
                         title=f'{day} {issue["action"]}（{key[:8]}）',
                         next_action=f'会計帳簿の{month}「月末点検」で {key[:8]} を確認し、「{issue["tabName"]}」で対応する')
                task_id=tasks.task_action(req)["id"]
            cache(ws,month,{key:task_id})
            out.append(dict(id=task_id,existing=bool(found),ref=key[:8]))
        return out


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("month")
    parser.add_argument("--project")
    parser.add_argument("--add",nargs="+")
    args=parser.parse_args()
    if not os.getenv("BRIDGE_HOME") or not MONTH.fullmatch(args.month) or bool(args.add)!=bool(args.project):
        parser.error("BRIDGE_HOME、対象月、登録先と選択項目を確認してください")
    ws=Path(os.environ["BRIDGE_HOME"]).resolve()
    if not (ws/"tools/tasks.py").is_file():
        parser.error("DayShirube の作業場所で実行してください")
    result=run(ws,args.month,args.project,selection(args.add or []))
    print(json.dumps(result,ensure_ascii=False))


if __name__=="__main__":
    try:
        main()
    except (OSError,ValueError,KeyError,subprocess.CalledProcessError) as exc:
        raise SystemExit("点検・登録を中断しました。登録済みの項目は再実行時に再利用します。"
                         + (str(exc) if type(exc) is ValueError else "対象月と保存場所を確認してください。"))
