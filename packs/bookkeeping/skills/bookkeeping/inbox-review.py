"""Inspect selected originals or publish reviewed hints. Never post to the books."""
import argparse
import datetime
import importlib.util
import json
import re
from decimal import Decimal
from pathlib import Path
import credential_text
import receipt_reader
from intake import ROOT, BOOK, PRIVATE, safe, read, save, sha, original, evidence


def check(ok):
    if not ok:
        raise SystemExit("対象月・原本番号・照合項目を確認してください。")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("month")
    parser.add_argument("ids",nargs="+")
    parser.add_argument("--review",type=Path)
    args=parser.parse_args()
    check(re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])",args.month))
    spec=importlib.util.spec_from_file_location("gmail_intake",safe(ROOT/"extensions/gmail-intake/api.py"))
    api=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    rows={r["id"]:r for r in api.inbox(ROOT,dict(month=args.month))["items"]}
    ids=set(args.ids)
    check(ids<=rows.keys())
    docs={d["sha256"]:d for d in evidence() if d["status"]=="ok"}
    updates=read(args.review.resolve(),{}) if args.review else {}
    if args.review:
        check(isinstance(updates,dict) and set(updates)==ids)
        credential_text.check(updates)
    result=[]
    for key in sorted(ids):
        row=dict(rows[key])
        if row["source"]!="bank" and row["kind"]!="link":
            path=safe(ROOT/docs[key]["file"] if key in docs else PRIVATE/"objects"/(key+"."+row["kind"]))
            check(sha(original(path))==key)
            row["path"]=str(path.relative_to(ROOT))
            if not args.review:
                if row["kind"]=="eml":
                    text=api.inbox(ROOT,dict(month=args.month,id=key))["text"]
                    row["read"]=receipt_reader.extract(text[:1800],key)
                elif row["kind"] in ("pdf","jpeg","jpg","png"):
                    try:
                        row["read"]=receipt_reader.preview(path,fields=True)
                    except SystemExit:
                        row["read"]={"state":"hold"}
        result.append(row)
        if args.review:
            item=updates[key]
            check(isinstance(item,dict) and item and set(item)<={"partner","date","yen","fx","entry","duplicate","same","reason"})
            if "same" in item:   # the same payment as a registered one: it stops being a candidate, so the match must be exact
                twin=next((d for d in docs.values() if d["id"]==item["same"]),None)
                check(row["source"]=="mail" and key not in docs and twin and "duplicate" not in item and "reason" not in item)
                if "fx" in item:
                    fx=twin.get("fx") or {}
                    check(fx.get("currency")==item["fx"].get("currency") and Decimal(str(fx["original"]))==Decimal(item["fx"]["original"]))
                else:
                    check(item.get("yen")==twin["amount"])
            for k,v in item.items():
                if k=="yen":
                    check(type(v) is int and 0<v<10**15)
                elif k=="fx":
                    check(isinstance(v,dict) and set(v)=={"original","currency"} and
                          re.fullmatch("[A-Z]{3}",v["currency"]) and re.fullmatch(r"\d{1,15}(?:\.\d{1,4})?",v["original"]))
                else:
                    check(isinstance(v,str) and 0<len(v)<=160)
                    if k=="date":
                        check(datetime.date.fromisoformat(v).isoformat()==v)
    if not args.review:
        print(json.dumps(result,ensure_ascii=False))
        return
    dest=BOOK/"group-intake"/("review-"+args.month+".json")
    data=read(dest,{"v":1,"items":{}})
    check(data["v"]==1)
    data["items"].update(updates)
    save(dest,data,True)
    check(read(dest,{})==data)
    print(len(ids))


if __name__=="__main__":
    main()
