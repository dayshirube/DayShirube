"""Bridge が使っている外部の部品（画面のライブラリ・Python のライブラリ・Codex）の版と、既知の脆弱性を調べて、上げる。

  python3 tools/deps.py check            新しい版と、今の版の既知の脆弱性を一覧にする
  python3 tools/deps.py check --strict   未対応の脆弱性か、調べられなかったものがあれば失敗で終わる（GitHub の毎日の確認用）
  python3 tools/deps.py update [名前…]   画面のライブラリを、同じ大きな版（x）の中の最新に上げる（名前が無ければ全部）
  python3 tools/deps.py update --major [名前…]   大きな版（x）も上げる（画面が壊れることがあるので、確かめてから）
  python3 tools/deps.py fetch 名前…      VENDOR.json に書いた今の版を取り寄せ直す（部品を新しく足したとき）
  python3 tools/deps.py bundle-licenses 名前…   依存をまとめて取り込んだ部品（mermaid など）の、依存のライセンス文を集める
                                             （npm で依存を解決し、<vendor の名前>.DEPENDENCIES.LICENSE.txt に書く。npm が要る）

- 画面のライブラリは app/vendor/ に同梱している（外部の CDN は使わない）。中身と版は app/vendor/VENDOR.json。
- 取り寄せ先: npm の公式レジストリ（registry.npmjs.org。公開されている sha512 と照らし合わせる）と、
  Toast UI の公式 CDN（uicdn.toast.com。HTTPS だけ）と、draw.io の公式リポジトリのリリースの印（tag）の中身
  （raw.githubusercontent.com/jgraph/drawio/。npm に公式の版が無いため。版は GitHub のリリースで調べる）と、Toast UI のライセンス文だけ
  GitHub の同じ版の印（raw.githubusercontent.com/nhn/tui.editor/）。ほかの場所からは取らない。
- 各部品のライセンス文は <名前>.LICENSE.txt として一緒に取り寄せる（THIRD_PARTY_NOTICES.md から案内する）。
- 脆弱性は OSV（api.osv.dev。Google の公開データベース）に、部品の名前と版だけを送って調べる。個人の情報は送らない。
  OSV に載らない draw.io、部品の中の部品、配布版に同梱する Python などは tools/deps_watch.py が調べる。
  調べる先が無いものは「未確認」と出す。読んで影響が無いと確かめた告知は tools/deps_reviewed.json に理由と期限を書く。
- 守り（乗っ取られた版を入れないため）: npm で非推奨（取り下げ）にされた版は使わない。出てから COOLDOWN_DAYS 日たっていない版は
  待つ（乗っ取りの多くは数日で見つかって取り下げられる）。ただし今の版に既知の脆弱性があるときは、それを直す最小の版
  （OSV の「修正された版」以上で一番小さい版）だけは待たずに上げてよい（fix_version）。それより新しい版は待つ。
  --now は、待ち期間をすべて飛ばすとき（手で確かめたうえで急ぐとき）。
- 上げたら VENDOR.json（版・sha256）を書き換え、changelog.d/ に1行残す（release.py が CHANGELOG.md へ取り込む）。Git の作業コピーなら、コミットは自分で。
"""
from __future__ import annotations

import base64
import fnmatch
import hashlib
import io
import json
import os
import re
import sys
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import deps_watch

CORE = Path(__file__).resolve().parent.parent
VENDOR = CORE / "app" / "vendor"
MANIFEST = VENDOR / "VENDOR.json"
REGISTRY = "https://registry.npmjs.org/"
URL_HOSTS = ("https://uicdn.toast.com/", "https://raw.githubusercontent.com/jgraph/drawio/",
             "https://raw.githubusercontent.com/nhn/tui.editor/",   # license text only (not in the npm Toast UI package)
             "https://raw.githubusercontent.com/kazuhikoarase/qrcode-generator/")   # license text only (not in the npm package)
UA = {"User-Agent": "bridge-deps"}
COOLDOWN_DAYS = 7


def _get(url: str, data: bytes | None = None, timeout: int = 30) -> bytes:
    import http.client
    req = urllib.request.Request(url, data=data, headers={**UA, **({"Content-Type": "application/json"} if data else {})})
    if url.startswith("https://api.github.com/") and os.environ.get("GITHUB_TOKEN"):
        req.add_unredirected_header("Authorization", "Bearer " + os.environ["GITHUB_TOKEN"])
    for attempt in range(3):   # プロキシ越しなどで途中で切れることがある → 取り直す（中身は呼び出し側で sha と照合する）
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except http.client.IncompleteRead:
            if attempt == 2 and data is None:   # それでも切れるときは curl で（再開・再試行に強い）
                import subprocess
                return subprocess.run(["curl", "-fsSL", "--retry", "5", "--retry-all-errors", "-A", UA["User-Agent"], url],
                                      check=True, capture_output=True, timeout=timeout * 4).stdout
            if attempt == 2:
                raise
        except (urllib.error.URLError, TimeoutError) as ex:   # a busy server or a lost connection, not a refusal
            if attempt == 2 or getattr(ex, "code", 500) < 500:
                raise
            time.sleep(3 * (attempt + 1))


def _ver(v: str) -> tuple:
    m = re.match(r"^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$", str(v or ""))
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)), m.group(4) is None) if m else (0, 0, 0, False)


def load_manifest() -> dict:
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def npm_meta(name: str) -> dict:
    return json.loads(_get(REGISTRY + name.replace("/", "%2F")))


def pkg_meta(name: str, x: dict) -> dict:
    """版の一覧（npm の形 {versions, time}）。source が github:持ち主/名前 の部品は GitHub のリリースから作る"""
    src = str(x.get("source") or "")
    if not src.startswith("github:"):
        return npm_meta(name)
    rel = json.loads(_get(f"https://api.github.com/repos/{src[7:]}/releases?per_page=30"))
    rel = [r for r in rel if not r.get("draft") and not r.get("prerelease")]
    return {"versions": {r["tag_name"].lstrip("v"): {} for r in rel}, "time": {r["tag_name"].lstrip("v"): r["published_at"] for r in rel}}


def fix_version(meta: dict, cur: str, vulns: list[dict] | None) -> str | None:
    """今の版の既知の脆弱性をすべて直す、出ている正式版のうち一番小さい版（無ければ None）。
    脆弱性ごとに「今より新しい修正された版」の最小を取り、その最大以上で一番小さい版（取り下げられた版は除く）。"""
    c, need = _ver(cur), None
    for v in vulns or []:
        fixes = [f for f in (v.get("fixed_all") or ([v["fixed"]] if v.get("fixed") else [])) if _ver(f) > c]
        if fixes:
            f = min(fixes, key=_ver)
            need = f if need is None or _ver(f) > _ver(need) else need
    if need is None:
        return None
    cands = [v for v, info in (meta.get("versions") or {}).items()
             if _ver(v)[3] and _ver(v) >= _ver(need) and not info.get("deprecated")]
    return min(cands, key=_ver, default=None)


def npm_targets(meta: dict, cur: str, now: bool = False, vulns: list[dict] | None = None) -> dict:
    """{same: 同じ大きな版の中で上げてよい最新, latest: 上げてよい最新, held: [待つ・使わない版と理由], fix: 修正版}。
    正式版（-beta などでない）だけ。今の版に脆弱性があれば、それを直す最小の版（fix）は待ち期間を飛ばす。"""
    import datetime as dt
    c, times, held = _ver(cur), meta.get("time") or {}, []
    fix = fix_version(meta, cur, vulns)
    ok = []
    for v, info in (meta.get("versions") or {}).items():
        if not _ver(v)[3] or _ver(v) <= c:
            continue
        if info.get("deprecated"):
            held.append({"version": v, "reason": "取り下げ", "note": str(info["deprecated"])[:120]})
            continue
        try:
            age = (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(times[v].replace("Z", "+00:00"))).days
        except Exception:
            age = None
        if age is not None and age < COOLDOWN_DAYS and not now and v != fix:
            held.append({"version": v, "reason": "待ち", "note": f"出てから{age}日（{COOLDOWN_DAYS}日たってから上げる）", "days_left": COOLDOWN_DAYS - age})
            continue
        ok.append(v)
    held.sort(key=lambda h: _ver(h["version"]))
    return {"same": max((v for v in ok if _ver(v)[0] == c[0]), key=_ver, default=None), "latest": max(ok, key=_ver, default=None),
            "held": held, "fix": fix if fix in ok else None}


def known_vulns(name: str, x: dict) -> list[dict]:
    """Advisories for the version of a bundled library, without those that were found not to apply."""
    src = str(x.get("source") or "")
    item = {"name": name, "version": x["version"]}
    item["vulns"] = (deps_watch.repo_advisories(_get, src[7:], x["version"]) if src.startswith("github:")
                     else deps_watch.osv(_get, {"package": {"name": name, "ecosystem": "npm"}, "version": x["version"]}))
    deps_watch.split_reviewed(item, deps_watch.reviewed())
    return item["vulns"]


def _python_items() -> list[dict]:
    """PyYAML of this computer, when it is not the version that a release carries (deps_watch.shipped)."""
    import mac_app
    try:
        import yaml
    except ImportError:
        return []
    if yaml.__version__ == mac_app.pinned("pyyaml")[0]:
        return []
    return [{"name": "PyYAML", "kind": "python", "version": yaml.__version__, "ecosystem": "PyPI",
             "how": "OS のパッケージ（sudo apt upgrade python3-yaml）で上げる。DayShirube が入れた分は tools/requirements-pyyaml.txt の版とハッシュを差し替える"}]


def _codex_latest(it: dict) -> None:
    """A newer Codex, only when DayShirube installed the one in use."""
    import codex_setup
    exe = codex_setup.find_bin()
    if exe and codex_setup.is_managed(exe):
        latest = (npm_meta(it["name"]).get("dist-tags") or {}).get("latest")
        it["latest"] = latest if _ver(latest) > _ver(it["version"]) else None


def check() -> dict:
    """{items: [{name, kind, version, same, latest, vulns, reviewed, unchecked, status, how?}], errors: []}。
    status: ok / update / major / wait / vuln / unknown（調べられない・調べる先が無い）"""
    import datetime as dt
    res, errors, rows = [], [], deps_watch.reviewed()
    for name, x in load_manifest().items():
        cur, meta = x["version"], {}
        it = {"name": name, "kind": "vendor", "version": cur, "files": list({**x.get("files", {}), **x.get("urls", {}), **{d + "/": 1 for d in x.get("dirs", {})}})}
        try:
            it["vulns"] = known_vulns(name, x)
        except Exception as ex:
            errors.append(f"{name}: 脆弱性を調べられません（{ex}）")
            it["vulns"] = None
        own = it["vulns"]
        try:
            meta = pkg_meta(name, x)
            it.update(npm_targets(meta, cur, vulns=own))   # 修正版は待ち期間を飛ばす
        except Exception as ex:
            errors.append(f"{name}: 版を調べられません（{ex}）")
        try:
            known, it["unchecked"] = deps_watch.parts(name, x, (meta.get("versions") or {}).get(cur) or {}, VENDOR)
            inside = deps_watch.part_vulns(_get, known)
            if own is not None:
                it["vulns"] = own + inside
        except Exception as ex:
            errors.append(f"{name}: 中の部品を調べられません（{ex}）")
            it["vulns"] = own or None
        res.append(it)
    try:
        others = deps_watch.shipped()
    except Exception as ex:
        errors.append(f"配布版の部品を読めません（{ex}）")
        others = []
    for it in _python_items() + others:
        try:
            deps_watch.check_shipped(_get, it)
            if it["kind"] == "codex":
                _codex_latest(it)
        except Exception as ex:
            errors.append(f"{it.get('label') or it['name']}: 調べられません（{ex}）")
            it["vulns"] = None
        res.append(it)
    for it in res:
        deps_watch.split_reviewed(it, rows)
        it["status"] = ("vuln" if it.get("vulns") else
                        "unknown" if it.get("vulns") is None else
                        "update" if it.get("same") else
                        "major" if it.get("latest") else
                        "wait" if any(h["reason"] == "待ち" for h in it.get("held") or []) else "ok")
        it["pulled"] = [h for h in it.get("held") or [] if h["reason"] == "取り下げ"]
    return {"checked_at": dt.datetime.now().isoformat(timespec="seconds"), "items": res, "errors": errors,
            "counts": {k: sum(1 for i in res if i["status"] == k) for k in ("vuln", "update", "major", "wait", "unknown", "ok")},
            "pulled": sum(len(i.get("pulled") or []) for i in res)}


def _sri_ok(data: bytes, integrity: str) -> bool:
    for part in (integrity or "").split():
        algo, _, b64 = part.partition("-")
        if algo in ("sha512", "sha384", "sha256") and hashlib.new(algo, data).digest() == base64.b64decode(b64):
            return True
    return False


def _is_license(local: str) -> bool:
    return bool(re.search(r"\.(LICENSE|NOTICES?)[^/]*$|(^|/)LICENSE[^/]*$", local))


def _npm_archive(name: str, version: str) -> tuple[dict, bytes]:
    meta = json.loads(_get(REGISTRY + name.replace("/", "%2F") + "/" + version))
    url, integrity = meta["dist"]["tarball"], meta["dist"].get("integrity")
    if not url.startswith(REGISTRY):
        raise RuntimeError(f"想定外の取り寄せ先: {url}")
    tgz = _get(url, timeout=120)
    if not _sri_ok(tgz, integrity):
        raise RuntimeError(f"{name}@{version}: 公開されている sha512 と一致しません")
    return meta, tgz


def _fetch_files(name: str, x: dict, version: str) -> dict[str, bytes]:
    """新しい版のファイル（vendor の中のファイル名 → 中身）。照合できないものは例外。"""
    got = {}
    if x.get("files") or x.get("dirs"):
        _, tgz = _npm_archive(name, version)
        with tarfile.open(fileobj=io.BytesIO(tgz), mode="r:gz") as tf:
            for local, member in (x.get("files") or {}).items():
                m = tf.getmember(member)   # 名前を決めて1つずつ読む（展開はしない）
                if not m.isfile():
                    raise RuntimeError(f"{member} がファイルではありません")
                got[local] = tf.extractfile(m).read()
            # フォルダごとの部品（Monaco など）: パッケージの中のフォルダ → vendor の中のフォルダ。exclude のものは入れない
            for local_dir, member_dir in (x.get("dirs") or {}).items():
                pre = member_dir.rstrip("/") + "/"
                for m in tf.getmembers():
                    if not m.name.startswith(pre) or not m.isfile():
                        continue
                    rel = m.name[len(pre):]
                    if any(fnmatch.fnmatch(rel, pat) for pat in x.get("exclude") or []):
                        continue
                    got[f"{local_dir}/{rel}"] = tf.extractfile(m).read()
    for local, tmpl in (x.get("urls") or {}).items():
        url = tmpl.replace("{v}", version)
        if not url.startswith(URL_HOSTS):
            raise RuntimeError(f"想定外の取り寄せ先: {url}")
        data = _get(url, timeout=120)
        if _is_license(local):   # ライセンス文には版が書かれていない（版の印 {v} の付いた場所から取るので、版はそろう）
            if "{v}" not in tmpl:
                raise RuntimeError(f"{local}: 版の印の付いた場所から取ってください")
        elif version not in data[:400].decode("utf-8", "replace") and f'VERSION="{version}"'.encode() not in data:
            raise RuntimeError(f"{url} の先頭に版 {version} が書かれていません")
        got[local] = data
    tops = tuple(d.split("/")[0] + "/" for d in (x.get("dirs") or {}))   # 「/」を含めてよいのは、フォルダの部品の置き場の中だけ
    for local in got:
        bad = any(p in ("", ".", "..") or p.startswith(".") for p in local.split("/"))
        if bad or ("/" in local and not local.startswith(tops)) or local in ("VENDOR.json",):
            raise RuntimeError(f"置き場所が不正: {local}")
    if name == "three":
        got["three.core.js"] = _three_uuid(got["three.core.js"])
    elif name == "@toast-ui/editor":
        key = "toastui-editor-all.min.js"
        got[key] = _shared_purify(_patch_vendor(got[key], _TOAST_CHANGES, name), name)
    elif name == "@aiden0z/pptx-renderer":
        key = "pptx-renderer.browser.es.js"
        got[key] = _patch_vendor(got[key], _PPTX_CHANGES, name)
    elif name == "monaco-editor":
        workers = [k for k in got if fnmatch.fnmatchcase(k, "monaco/vs/assets/ts.worker-*.js")]
        if len(workers) != 1:
            raise RuntimeError("Review the Monaco TypeScript worker layout before updating.")
        key = workers[0]
        got[key] = _patch_vendor(got[key], _MONACO_CHANGES, name)
    return got


# Apply these changes only after verifying the upstream archive. Keep the installed
# checksums in VENDOR.json in sync with the patched output.
def _patch_vendor(source: bytes, changes: tuple, name: str) -> bytes:
    for old, new in changes:
        if source.count(old) != 1:
            raise RuntimeError(f"{name} changed. Review the local security patch before updating.")
        source = source.replace(old, new)
    return source


# The editor carries DOMPurify 2.3.3 (February 2023) and has had no release since.
# Cut that copy out and use the one the page already loads, which this tool keeps
# current. The digest covers every removed byte, so a new editor build stops here.
_TOAST_PURIFY = (b"368:function(e){\n/*! @license DOMPurify 2.3.3 ", b"},928:function(e,t,n){",
                 "6a35bb8d4dbc6ef0fbe858a7d2030bde16a6e7d1766fb3f62bba70930f77a8b1")


def _shared_purify(source: bytes, name: str) -> bytes:
    start, end, digest = _TOAST_PURIFY
    head, found, rest = source.partition(start)
    body, closed, tail = rest.partition(end)
    if not found or not closed or hashlib.sha256(found + body).hexdigest() != digest or b"DOMPurify 2." in head + tail:
        raise RuntimeError(f"{name} changed. Review the sanitizer it carries before updating.")
    return head + b"368:function(e){e.exports=window.DOMPurify" + closed + tail


# Match an empty task before a newline without consuming its closing bracket twice.
_TOAST_CHANGES = (
    (b" * @license MIT\n */", b" * @license MIT\n * DayShirube patch: parse empty task items even without trailing whitespace,\n * sanitize with the DOMPurify loaded by the page, and parse pasted Word lists in an inert document.\n */"),
    (rb"Xd=/^\[([ \txX])\][ \t]+/", rb"Xd=/^\[([ \txX])\]([ \t]+|(?=\n|$))/"),
    (b"n.stringContent.substring(o-1)", b"n.stringContent.substring(o-(r[2]?1:0))"),
    # Lists pasted from Word are parsed before any cleaning. In the page's own document,
    # that runs handlers such as onerror, so parse them in a document that runs nothing.
    (b'function Pf(e){var t=document.createElement("div");t.innerHTML=e;',
     b'function Pf(e){var t=document.implementation.createHTMLDocument("").createElement("div");t.innerHTML=e;'),
    (b'o=document.createElement("li");o.innerHTML=r,',
     b'o=document.implementation.createHTMLDocument("").createElement("li");o.innerHTML=r,'),
)


# Copy own data only, never merge into inherited objects, and limit layout writes
# to the six chart fields in the bundled renderer.
_PPTX_CHANGES = (
    (b't.hasOwnProperty(o) && o !== C0 && (e[o] = at(t[o]));',
     b'Object.hasOwn(t, o) && o !== "__proto__" && o !== "constructor" && o !== "prototype" && (e[o] = at(t[o]));'),
    (b'if (e.hasOwnProperty(r) && r !== C0) {\n'
     b'      var i = t[r], a = e[r];',
     b'if (Object.hasOwn(e, r) && r !== "__proto__" && r !== "constructor" && r !== "prototype") {\n'
     b'      var i = Object.hasOwn(t, r) ? t[r] : void 0, a = e[r];'),
    (b's(sc[0], t, i), s(sc[1], t, a);',
     b't.width = i.width, t.left = i.left, t.right = i.right;\n'
     b'  t.height = a.height, t.top = a.top, t.bottom = a.bottom;'),
    (b'  function s(u, d, c) {\n'
     b'    rf(u, function(h) {\n'
     b'      d[h] = c[h];\n'
     b'    });\n'
     b'  }\n',
     b''),
)


# DayShirube uses the bundled TypeScript service only. Do not load worker scripts
# from message data, even when the requested URL is same-origin.
_MONACO_CHANGES = (
    (b'function YGe(v,f){let T=FR;if(f.customWorkerPath)if(typeof importScripts>"u")'
     b'console.warn("Monaco is not using webworkers for background tasks, and that is needed to support the customWorkerPath flag");'
     b'else{self.importScripts(f.customWorkerPath);const M=self.customTSWorkerFactory;'
     b'if(!M)throw new Error(`The script at ${f.customWorkerPath} does not add customTSWorkerFactory to self`);'
     b'T=M(FR,$Ge,qi)}return new T(v,f)}',
     b'function YGe(v,f){if(f.customWorkerPath)throw new Error("Custom TypeScript workers are disabled");return new FR(v,f)}'),
)


def _three_uuid(source: bytes) -> bytes:
    """Apply the local Web Crypto change after npm integrity verification, before hashing."""
    start = source.find(b"function generateUUID() {")
    end = source.find(b"\n}", start) + 1
    original = b"".join(f"\tconst d{i} = Math.random() * 0xffffffff | 0;\n".encode() for i in range(4))
    if start < 0 or end <= start or source[start:end].count(original) != 1:
        raise RuntimeError("Three.js UUID implementation changed. Review the local Web Crypto patch before updating.")
    secure = (b"\t// DayShirube: use Web Crypto for UUID entropy.\n"
              b"\tconst [ d0, d1, d2, d3 ] = globalThis.crypto.getRandomValues( new Uint32Array( 4 ) );\n")
    return source[:start] + source[start:end].replace(original, secure) + source[end:]


def _tree_sha256(files: dict[str, bytes], prefix: str) -> str:
    """フォルダの部品の照合用: 中のファイル（パスと中身の sha256）を並べたものの sha256"""
    h = hashlib.sha256()
    for k in sorted(k for k in files if k.startswith(prefix + "/")):
        h.update(f"{k[len(prefix) + 1:]}\0{hashlib.sha256(files[k]).hexdigest()}\n".encode())
    return h.hexdigest()


def _write(name: str, x: dict, files: dict[str, bytes]) -> None:
    """取り寄せたファイルを vendor に置く。フォルダの部品は、一度別の場所に書いてから入れ替える（古い版のファイルを残さない）"""
    import shutil
    for d in x.get("dirs") or {}:
        tmp = VENDOR / (d + ".new")
        shutil.rmtree(tmp, ignore_errors=True)
        for k, data in files.items():
            if k.startswith(d + "/"):
                q = tmp / k[len(d) + 1:]
                q.parent.mkdir(parents=True, exist_ok=True)
                q.write_bytes(data)
        old = VENDOR / (d + ".old")
        shutil.rmtree(old, ignore_errors=True)
        if (VENDOR / d).exists():
            (VENDOR / d).replace(old)
        tmp.replace(VENDOR / d)
        shutil.rmtree(old, ignore_errors=True)
    for local, data in files.items():
        if any(local.startswith(d + "/") for d in x.get("dirs") or {}):
            continue
        (VENDOR / local).parent.mkdir(parents=True, exist_ok=True)
        tmp = VENDOR / (local + ".new")
        tmp.write_bytes(data)
        tmp.replace(VENDOR / local)
    x["sha256"] = {**{local: hashlib.sha256(data).hexdigest() for local, data in files.items()
                      if not any(local.startswith(d + "/") for d in x.get("dirs") or {})},
                   **{d + "/": _tree_sha256(files, d) for d in x.get("dirs") or {}}}


def fetch(names: list[str]) -> list[str]:
    """VENDOR.json に書いた今の版をそのまま取り寄せて置く（新しく足した部品・消えたファイルの入れ直し）"""
    man = load_manifest()
    done = []
    for name in names:
        x = man[name]
        _write(name, x, _fetch_files(name, x, x["version"]))
        done.append(f"{name} {x['version']}")
    MANIFEST.write_text(json.dumps(man, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return done


def update(names: list[str] | None = None, major: bool = False, now: bool = False) -> list[str]:
    """画面のライブラリを上げる。変えたものの説明の一覧を返す。"""
    man = load_manifest()
    done = []
    for name, x in man.items():
        if names and name not in names:
            continue
        cur = x["version"]
        try:
            vulns = known_vulns(name, x)
        except Exception:
            vulns = []   # 調べられないときは、ふだんどおり待ち期間を守る
        tg = npm_targets(pkg_meta(name, x), cur, now=now, vulns=vulns)
        target = tg["latest"] if major else tg["same"]
        if not target:
            continue
        _write(name, x, _fetch_files(name, x, target))
        x["version"] = target
        done.append(f"{name} {cur} → {target}")
    if done:
        MANIFEST.write_text(json.dumps(man, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        _changelog("画面のライブラリを上げた（`tools/deps.py update`）: " + "、".join(done))
    return done


def _changelog(line: str) -> None:
    """変更履歴は changelog.d/ に1ファイル（release.py が版を作るときに CHANGELOG.md へ取り込む）。"""
    import datetime as dt
    today = dt.date.today().isoformat()
    f = CORE / "changelog.d" / f"{today}-deps-update.md"
    try:
        f.parent.mkdir(exist_ok=True)
        with f.open("a", encoding="utf-8") as out:
            out.write(f"- **{today}** {line}\n")
    except OSError:
        pass


def text(r: dict) -> str:
    lab = {"vuln": "⚠ 脆弱性あり", "update": "↑ 上げられる", "major": "↑ 大きな更新あり（確かめてから）", "wait": "… 新しい版を待ち中", "unknown": "? 未確認", "ok": "✓ 最新"}
    rows = []
    for i in r["items"]:
        nxt = i.get("same") if i["status"] == "update" else i.get("latest") if i["status"] in ("major", "vuln") else None
        rows.append(f"{lab[i['status']]:<20} {i.get('label') or i['name']:<20} {i['version']}{f' → {nxt}' if nxt and nxt != i['version'] else ''}")
        for v in i.get("vulns") or []:
            fx = f"（{v['fixed']} で修正）" if v.get("fixed") else ""
            inside = f"［中の {v['part']} {v['part_version']}］" if v.get("part") else ""
            rows.append(f"    {inside}{v['id']} {v.get('severity') or ''} {v['summary']}{fx}")
        if i.get("reviewed"):
            rows.append(f"    影響なしと確認済み {len(i['reviewed'])}件: {', '.join(v['id'] for v in i['reviewed'])}（{min(v['until'] for v in i['reviewed'])} まで）")
        if i.get("unchecked"):
            rows.append(f"    中の部品で未確認: {', '.join(i['unchecked'])}")
        if i.get("fix"):
            rows.append(f"    {i['fix']}: 脆弱性の修正版なので、待ち期間を飛ばして上げられる")
        for h in i.get("held") or []:
            rows.append(f"    {h['version']}: {'取り下げられた版なので使わない' if h['reason'] == '取り下げ' else h['note']}")
        if i["status"] != "ok" and i.get("how"):
            rows.append(f"    上げ方: {i['how']}")
    rows += [f"  ! {e}" for e in r["errors"]]
    c = r["counts"]
    rows.append(f"脆弱性 {c['vuln']}件・上げられる {c['update']}件・大きな更新 {c['major']}件・待ち {c['wait']}件・未確認 {c['unknown']}件"
                + (f"・取り下げられた版 {r['pulled']}件（使わない）" if r.get("pulled") else "") + f"（{r['checked_at']}）")
    if c["vuln"] or c["update"]:
        rows.append("上げるとき: python3 tools/deps.py update")
    return "\n".join(rows)


BUNDLED = {"mermaid", "drawio"}
# draw.io の各タグの build.xml、同梱ファイルのバナー、rough/README.md を照合した版。
# Regenerator runtime はバナーに版がないため、配布元のライセンス文の取得版を指定する。
DRAWIO_BUNDLED = {"32.7.4": {"dompurify": "3.4.18", "pako": "2.2.0", "regenerator-runtime": "0.14.1",
                            "roughjs": "4.6.6", "spin.js": "2.0.0"},
                  "32.7.7": {"dompurify": "3.5.0", "pako": "2.2.0", "regenerator-runtime": "0.14.1",
                            "roughjs": "4.6.6", "spin.js": "2.0.0"},
                  "32.8.3": {"dompurify": "3.5.1", "pako": "2.2.0", "regenerator-runtime": "0.14.1",
                            "roughjs": "4.6.6", "spin.js": "2.0.0"}}


def _mermaid_bundled(version: str) -> list[tuple[str, str]]:
    """実際に同梱する mermaid.min.js のソースマップに載っている npm パッケージ。"""
    _, tgz = _npm_archive("mermaid", version)
    with tarfile.open(fileobj=io.BytesIO(tgz), mode="r:gz") as tf:
        script = tf.extractfile("package/dist/mermaid.min.js").read()
        if script != (VENDOR / "mermaid.min.js").read_bytes():
            raise RuntimeError("mermaid.min.js がソースマップの配布版と一致しません")
        sources = json.load(tf.extractfile("package/dist/mermaid.min.js.map"))["sources"]
    packages = set()
    for path in sources:
        if "/node_modules/" not in path:
            continue
        match = re.search(r"/\.pnpm/([^/]+)/node_modules/((?:@[^/]+/)?[^/]+)/", path)
        if not match:
            raise RuntimeError(f"Mermaid のソースマップで依存の版を判定できません: {path}")
        location, name = match.groups()
        prefix = name.replace("/", "+") + "@"
        installed = location.removeprefix(prefix).split("_", 1)[0].split("(", 1)[0]
        if not location.startswith(prefix) or not re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)*", installed):
            raise RuntimeError(f"Mermaid のソースマップで依存の版を判定できません: {path}")
        packages.add((name, installed))
    if not packages:
        raise RuntimeError("Mermaid のソースマップに npm 依存が見つかりません")
    return sorted(packages)


def bundle_licenses(name: str) -> str:
    """バンドルに収録された版のライセンス文をまとめる。"""
    from concurrent.futures import ThreadPoolExecutor

    x = load_manifest()[name]
    version = x["version"]
    if name == "mermaid":
        packages = _mermaid_bundled(version)
        evidence = "公式 npm 配布物のソースマップで同梱版を確認しました。"
    else:
        if version not in DRAWIO_BUNDLED:
            raise RuntimeError(f"draw.io {version} のビルド設定とバナーを照合し、DRAWIO_BUNDLED に部品の版を記録してください")
        packages = sorted(DRAWIO_BUNDLED[version].items())
        evidence = "公開タグのビルド設定と同梱部品のバナーで版を確認しました。Regenerator runtime は版の記載がないため、配布元の MIT ライセンス文を記載します。"

    def notice(package: tuple[str, str]) -> str:
        dep, installed = package
        meta, data = _npm_archive(dep, installed)
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
            mem = sorted((m for m in tf.getmembers() if m.isfile() and re.fullmatch(r"[^/]+/(licen[cs]e|copying|notice)(\.[a-z]+)?", m.name, re.I)),
                         key=lambda m: m.name)
            texts = [tf.extractfile(m).read().decode("utf-8", "replace").strip() for m in mem]
            if not texts and "package/README.md" in tf.getnames():
                readme = tf.extractfile("package/README.md").read().decode("utf-8", "replace")
                section = re.search(r"^#{1,6} (?:MIT )?License[^\S\r\n]*\r?\n(.*?)(?=^#{1,6} |\Z)",
                                    readme, re.MULTILINE | re.DOTALL | re.IGNORECASE)
                if section and "Permission is hereby granted" in section[1]:
                    texts = [section[1].strip()]
        if not texts:
            raise RuntimeError(f"{dep}@{installed}: ライセンス文が見つかりません")
        label = "（ライセンス文の取得版 " + installed + "）" if name == "drawio" and dep == "regenerator-runtime" else installed
        return f"## {dep} {label}（{meta.get('license') or 'ライセンス文を参照'}）\n\n" + "\n\n".join(texts)

    with ThreadPoolExecutor(max_workers=6) as pool:
        parts = list(pool.map(notice, packages))
    head = (f"# {name} に取り込まれている部品のライセンス文\n\n"
            f"{name} {version} の部品（{len(packages)} 件）のライセンス文です。{evidence}"
            f"npm の公開ハッシュと照合して取得しています。\n\n")
    out = VENDOR / f"{name}.DEPENDENCIES.LICENSE.txt"
    out.write_text(head + "\n\n---\n\n".join(parts) + "\n", encoding="utf-8")
    return f"{out.name}: {len(packages)} 件"


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a or a[0] == "check":
        r = check()
        print(json.dumps(r, ensure_ascii=False, indent=1) if "--json" in a else text(r))
        if "--strict" in a and (r["errors"] or r["counts"]["vuln"]):
            sys.exit(1)
    elif a[0] == "fetch" and a[1:]:
        print("\n".join(fetch(a[1:])))
    elif a[0] == "bundle-licenses" and a[1:]:
        print("\n".join(bundle_licenses(n) for n in a[1:]))
    elif a[0] == "update" and not (CORE / ".git").exists():
        sys.exit("Libraries are updated only in the git checkout. A release gets them with an app update.")
    elif a[0] == "update":
        names = [x for x in a[1:] if not x.startswith("--")]
        done = update(names or None, major="--major" in a, now="--now" in a)
        print("\n".join(done) if done else "上げるものはありません（大きな版を上げるときは --major）")
        if done:
            print("画面を再読み込み（Ctrl+F5）して、資料の図・メモ帳のエディタ・Markdown の表示を確かめてください。Git の作業コピーなら、確かめてからコミット。")
    else:
        print(__doc__)
        sys.exit(1)
