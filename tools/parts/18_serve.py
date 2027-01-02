# tasks.py の一部: 編集モードのサーバー（tasks.py serve）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

import subprocess

DEPS_FILE = GEN / "deps.json"   # 部品（画面のライブラリなど）の版と脆弱性を調べた結果（tools/deps.py）。1日1回


def deps_status(force: bool = False) -> dict:
    """前に調べた結果（1日以内）を返す。古ければ調べ直す（ネットに出す。送るのは部品の名前と版だけ）。
    Only in a git checkout: people who use a release get tested libraries with an app update."""
    if not (APP / ".git").exists():
        return {"items": [], "counts": {}}
    import json
    import deps
    try:
        old = json.loads(DEPS_FILE.read_text(encoding="utf-8"))
    except Exception:
        old = None
    if not force and net_quiet():
        return deps.review_cached(old) if old else {"items": [], "counts": {}}
    if old and not force:
        try:
            if dt.datetime.now() - dt.datetime.fromisoformat(old["checked_at"]) < dt.timedelta(hours=24):
                return deps.review_cached(old)
        except Exception:
            pass
    try:
        r = deps.check()
    except Exception as ex:
        if old:
            return deps.review_cached(old)
        return {"error": f"調べられませんでした（ネットにつながっていない など）: {ex}"}
    try:
        GEN.mkdir(exist_ok=True)
        DEPS_FILE.write_text(json.dumps(r, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass
    return r


def _startup_identity() -> dict:
    import hashlib
    def key(path):
        return hashlib.sha256(os.fsencode(path.resolve())).hexdigest()
    return {"workspace": key(ROOT), "core": key(APP)}


def serve(port: int = 8765) -> None:
    managed_desktop = sys.platform == "win32" and os.environ.get("BRIDGE_WINDOWS_DESKTOP_MANAGED") == "1"
    if managed_desktop:
        # Only the shutdown watcher should read the launcher's pipe. Git and other
        # child processes can block on Windows if they inherit that pending read.
        desktop_pipe = os.dup(sys.stdin.fileno())
        with open(os.devnull, "rb") as empty:
            os.dup2(empty.fileno(), sys.stdin.fileno())

    try:   # packs that left the app move to the workspace before the first screen is served
        import pack_handoff
        if handed := pack_handoff.run(ROOT):
            print(f"[pack handoff] now in the workspace: {', '.join(handed)}")
    except Exception as ex:
        print(f"[pack handoff] {ex}")
    import ics_subscriptions
    ics_feeds = ics_subscriptions.Subscriptions(GEN)
    """Webアプリをブラウザから編集できるようにするローカルサーバー（127.0.0.1 のみ）。"""
    import json
    from functools import partial
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    import mac_update
    import update_notice
    import pc_disk
    import pc_monitor
    import wsl_env

    def notify_pc_load(event):
        profile = load_profile()
        _, notifier = _notifier(profile.get("preferences") or {})
        if notifier:
            import server_text
            say = partial(server_text.say, load_ui()["language"])
            reason = event["reason"]
            windows = sys.platform != "darwin"
            cpu = say("CPU が最大 {n}% になりました。", n=f"{event['peak_cpu']:.0f}")
            if windows and reason in ("memory", "both"):
                body = say("WSL のメモリの使用率が {n}% になりました。", n=event["wsl_pct"]) if event.get("inside") else \
                    say("物理メモリの使用率が {n}% になりました。", n=event["memory_pct"])
                if reason == "both":
                    body += " " + cpu
            else:
                body = {
                    "cpu": cpu,
                    "memory": say("メモリプレッシャーの上昇が続きました。"),
                    "both": say("CPU の高負荷とメモリプレッシャーの上昇が続きました。"),
                }[reason]
            event_at = event["at"]
            title = say("PC の負荷が高くなっています" if windows else "Mac の負荷が高くなっています")
            notifier.show(title, body,
                          url=f"http://localhost:{port}/#/pc?event={event_at}", tag=f"dayshirube-pc-load-{event_at}")

    monitor = pc_monitor.Monitor(GEN, notify_pc_load) if sys.platform in ("darwin", "win32") or wsl_env.is_wsl() else None

    def notify_disk(event, drive=""):
        profile = load_profile()
        _, notifier = _notifier(profile.get("preferences") or {})
        if notifier:
            import server_text
            say = partial(server_text.say, load_ui()["language"])
            free, grown = (f"{event[k] / 1048576:.0f}" for k in ("free", "grown"))
            low = event["reason"] == "low"
            notifier.show(say("ディスクの空きが少なくなっています") if low else say("ディスクの使用量が増えています"),
                          say("空きは {n} GB です。減らせるものを確かめられます。", n=free) if low else
                          say("前回の測定から {n} GB 増えました。減らせるものを確かめられます。", n=grown),
                          url=f"http://localhost:{port}/#/pc-disk{'?drive=' + drive if drive else ''}", tag=f"dayshirube-pc-disk{drive}")

    disks = {"": pc_disk.Disk(GEN, ROOT, notify_disk)}
    if wsl_env.is_wsl():
        disks["c"] = pc_disk.WindowsDisk(GEN, ROOT, partial(notify_disk, drive="c"))

    import phone_ai
    phone_requests = phone_ai.PhoneAI(chat_agents, chat_start_request, chat_poll, chat_stop, _CHAT_LOCK,
                                      partial(chat_approve_answer, via="phone"), workspace=ROOT)

    class H(SimpleHTTPRequestHandler):
        def parse_request(self) -> bool:
            if not super().parse_request():
                return False
            # 更新系 API も応答に画面データを含む。メソッド・経路を選ぶ前に接続先を確かめる。
            if not self._local_ok():
                self.send_error(403)
                return False
            return True

        def log_message(self, fmt_, *a):
            if "/api/" in str(a[0] if a else ""):
                sys.stderr.write("%s %s\n" % (dt.datetime.now().strftime("%H:%M:%S"), fmt_ % a))

        def log_request(self, code="-", size="-"):   # 成功した GET（画面の定期確認など）は出さない。失敗と書き込みだけ残す
            c = getattr(code, "value", code)
            if self.command == "GET" and str(c).isdigit() and int(c) < 400:
                return
            super().log_request(code, size)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            if getattr(self, "_own_screen", False):   # another site must not lay our buttons under its own page
                self.send_header("X-Frame-Options", "SAMEORIGIN")
            super().end_headers()

        def _lost_page(self, code, reason="") -> bool:
            """Answer a failed page load with a way back to the app (tools/lost_page.py). False when it is not a page load."""
            import lost_page
            if code < 400 or not lost_page.wanted(self.command, self.headers):
                return False
            body = lost_page.render(code, reason, load_ui()["language"])
            self.send_response(code)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return True

        def send_error(self, code, message=None, explain=None):
            # A malformed request fails before its headers are read.
            if not hasattr(self, "headers") or not self._local_ok() or not self._lost_page(int(code)):
                super().send_error(code, message, explain)

        def _json(self, code, obj):
            if code >= 400 and self._lost_page(code, obj.get("error") if isinstance(obj, dict) else ""):
                return
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _chat_stream(self, jid: str, since: int) -> None:
            """会話の返事を SSE で送る（形は chat_poll と同じ {events, next, done, session}）。終わったら閉じる。"""
            import time
            local_controls = self._term_ok()
            try:
                r = chat_poll(jid, since, local_controls=local_controls)
            except ValueError as ex:   # 無いジョブ（serve の再起動後など）
                return self._json(404, {"error": str(ex)})
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            self.close_connection = True
            quiet = time.monotonic()
            try:
                while True:
                    if r["events"] or r["done"]:
                        self.wfile.write(("data: " + json.dumps(r, ensure_ascii=False) + "\n\n").encode("utf-8"))
                        self.wfile.flush()
                        quiet = time.monotonic()
                        if r["done"]:
                            return
                    elif time.monotonic() - quiet > 15:   # 閉じた画面に気づくため
                        self.wfile.write(b": ping\n\n")
                        self.wfile.flush()
                        quiet = time.monotonic()
                    time.sleep(0.2)
                    r = chat_poll(jid, r["next"], local_controls=local_controls)
            except (OSError, ValueError):   # 画面が閉じた・ジョブが消えた
                return

        def _local_ok(self) -> bool:
            hosts = self.headers.get_all("Host", [])
            if len(hosts) != 1:
                return False
            return re.fullmatch(r"(?:localhost|127\.0\.0\.1)(?::[0-9]+)?", hosts[0], re.I | re.ASCII) is not None

        def _safe_page(self) -> bool:
            """True when the asset is requested by a page opened in safe mode (http://localhost:8765/?safe).
            Same-origin requests carry the page URL in Referer, so stylesheets in <head> follow it too."""
            from urllib.parse import parse_qs, urlparse
            ref = urlparse(self.headers.get("Referer") or "")
            return self._local_ok() and ref.hostname in ("localhost", "127.0.0.1") and "safe" in parse_qs(ref.query, keep_blank_values=True)

        def _term_ok(self) -> bool:
            """ターミナル: この PC の画面からだけ（スマホ・Cloud の入口 remote.py を通ったものは X-Bridge-Remote が付く）"""
            return (self._local_ok() and self.headers.get("X-Focus") == "1" and not self.headers.get("X-Bridge-Remote")
                    and self.headers.get("Sec-Fetch-Site") in (None, "same-origin", "none"))

        def _doc_api(self) -> bool:
            from urllib.parse import parse_qs, unquote, urlparse
            u = urlparse(self.path)
            if u.path.startswith("/doc-file/"):   # HTML の資料と、そこから相対パスで読む部品（<iframe> からなのでヘッダ検査なし）
                if not self._local_ok():
                    self._json(403, {"error": "forbidden"}); return True
                try:
                    raw = unquote(u.path[len("/doc-file"):])
                    f = doc_safe_path(str(to_linux_path(raw)) if sys.platform == "win32" else raw, set(DOC_FILE_MIME))
                    body = f.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", DOC_FILE_MIME[f.suffix.lower()])
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "no-store")
                    # 別の出どころとして動かす（Bridge の画面・API・保存には触れない）。スクリプト・フォーム・新しいタブは許す
                    self.send_header("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads")
                    self.end_headers()
                    self.wfile.write(body)
                except PermissionError as ex:
                    self._json(403, {"error": str(ex)})
                except (FileNotFoundError, OSError) as ex:
                    self._json(404, {"error": str(ex)})
                return True
            if u.path.startswith("/api/pack-image/"):  # 入っている標準パックが管理する写真
                if not self._local_ok() or self.headers.get("Sec-Fetch-Site") == "cross-site":
                    self._json(403, {"error": "forbidden"}); return True
                image = pack_hook("jpeg", u.path)
                try:
                    if image is None:
                        raise FileNotFoundError
                    body = image(parse_qs(u.query))
                    self.send_response(200)
                    self.send_header("Content-Type", "image/png" if body.startswith(b"\x89PNG") else
                                     "image/webp" if body[:4] == b"RIFF" and body[8:12] == b"WEBP" else "image/jpeg")
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cross-Origin-Resource-Policy", "same-origin")
                    self.end_headers()
                    self.wfile.write(body)
                except (ValueError, OSError):
                    self._json(404, {"error": "写真が見つかりません"})
                return True
            if u.path.startswith("/api/memo-img/"):   # メモに貼った画像（<img> からなのでヘッダ検査なし。data/memos/img/ の画像のみ）
                if not self._local_ok():
                    self._json(403, {"error": "forbidden"}); return True
                try:
                    f = memo_image_path(unquote(u.path[len("/api/memo-img/"):]))
                    body = f.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", IMG_MIME[f.suffix.lower()])
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "max-age=86400")
                    self.end_headers()
                    self.wfile.write(body)
                except (FileNotFoundError, OSError) as ex:
                    self._json(404, {"error": str(ex)})
                return True
            if u.path == "/api/notify/preview-sound":
                if not self._local_ok() or self.headers.get("X-Bridge-Remote") or self.headers.get("Sec-Fetch-Site") not in (None, "same-origin", "none"):
                    self._json(403, {"error": "forbidden"})
                    return True
                import macnotify
                try:
                    audio = macnotify.preview_sound((parse_qs(u.query).get("name") or [""])[0])
                except (OSError, subprocess.SubprocessError):
                    self._json(404, {"error": "sound unavailable"})
                    return True
                size = len(audio)
                try:
                    span = chat_media.video_range(self.headers.get("Range", ""), size)
                except ValueError:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return True
                first, last = span or (0, size - 1)
                self.send_response(206 if span else 200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(last - first + 1))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cross-Origin-Resource-Policy", "same-origin")
                if span:
                    self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
                self.end_headers()
                try:
                    self.wfile.write(audio[first:last + 1])
                except (BrokenPipeError, ConnectionResetError):
                    pass
                return True
            if u.path not in ("/api/settings", "/api/remote", "/api/mobile-connection", "/api/account", "/api/codex/folder", "/api/health", "/api/docs", "/api/docs/search", "/api/search", "/api/md", "/api/raw", "/api/chat-image", "/api/chat-watch", "/api/pdf", "/api/office", "/api/launcher", "/api/launcher/apps", "/api/versions", "/api/memos", "/api/memo", "/api/minutes", "/api/person", "/api/claude", "/api/toolbox", "/api/agent-setup", "/api/cli-updates", "/api/start", "/api/apps", "/api/pc", "/api/ics", "/api/google-calendar", "/api/google-calendar/links", "/api/deps", "/api/overdue", "/api/review-quick", "/api/chat", "/api/chat/stream", "/api/chat-waiting", "/api/notify-history", "/api/notify", "/api/bots", "/api/routines", "/api/loose-ends", "/api/network", "/api/spare", "/api/work", "/api/work-job", "/api/task-sync", "/api/slack", "/api/code", "/api/secrets", "/api/recordings", "/api/skills", "/api/skill-grow", "/api/activity", "/api/pack-catalog", "/api/pack-release-card", "/api/licenses", "/api/terminal", "/api/web", "/api/web-library") and not pack_hook("get", u.path):   # パックの GET（/api/learning など）も通す
                return False
            if not self._local_ok():
                self._json(403, {"error": "forbidden"})
                return True
            q = parse_qs(u.query)
            try:
                if u.path in ("/api/raw", "/api/chat-image"):  # <img> から読み込む（旧画面の URL にも対応）
                    raw = (q.get("path") or [""])[0]
                    chat_image = u.path == "/api/chat-image" or q.get("chat") == ["1"]
                    chat_preview = chat_media.workspace_preview_path(raw, GEN) if chat_image else None
                    f = chat_preview or doc_safe_path(raw, IMG_EXT)
                    body = f.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", IMG_MIME[f.suffix.lower()])
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Content-Security-Policy", "sandbox")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    if chat_image:
                        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
                    self.end_headers()
                    self.wfile.write(body)
                    return True
                if u.path == "/api/chat-watch":  # what the AI's hidden test browsers show (tools/chat_watch.py). <img> reads a frame
                    jid = (q.get("job") or [""])[0]
                    if not q.get("frame"):
                        self._json(200, chat_watch_frames(jid))
                        return True
                    body = chat_watch.frame_image(GEN, (CHAT_JOBS.get(jid) or {}).get("watch") or jid, q["frame"][0])
                    self.send_response(200)
                    self.send_header("Content-Type", "image/jpeg")
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Security-Policy", "sandbox")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cross-Origin-Resource-Policy", "same-origin")
                    self.end_headers()
                    self.wfile.write(body)
                    return True
                if u.path == "/api/pdf":  # PDF（<iframe> で画面の中に出すのでヘッダ検査なし。許可フォルダの PDF のみ）
                    f = doc_safe_path((q.get("path") or [""])[0], PDF_EXT)
                    body = f.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/pdf")
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(body)
                    return True
                if self.headers.get("X-Focus") != "1":
                    self._json(403, {"error": "forbidden"})
                    return True
                if u.path == "/api/web":   # 右パネルの Web: ページを取って、埋め込めるかと本文を返す（tools/web_fetch.py。この PC の画面からだけ）
                    if not self._term_ok():
                        self._json(403, {"error": "この PC の画面からだけ使えます"})
                        return True
                    import web_fetch
                    try:
                        self._json(200, web_fetch.search(q["q"][0]) if q.get("q") else web_fetch.fetch((q.get("url") or [""])[0]))   # q= は Web 検索
                    except (ValueError, OSError) as ex:
                        self._json(400, {"error": str(ex)})
                    return True
                if u.path == "/api/web-library":   # Bookmarks and history of the right-panel Web (tools/web_library.py; this PC only)
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                        return True
                    import web_library
                    self._json(200, web_library.view(DATA, GEN))
                    return True
                if u.path == "/api/terminal":   # ターミナルの続きの出力（tools/terminal.py。この PC の画面からだけ）
                    if not self._term_ok():
                        self._json(403, {"error": "ターミナルはこの PC の画面からだけ使えます"})
                        return True
                    import terminal
                    try:
                        self._json(200, terminal.handle_get((q.get("id") or [""])[0], int((q.get("since") or ["0"])[0])))
                    except LookupError as ex:
                        self._json(404, {"error": str(ex)})
                    return True
                if u.path == "/api/office":  # PowerPoint・Word の中身（資料ビューアが画面の中で描く。office-view.js。許可フォルダのものだけ）
                    f = doc_safe_path((q.get("path") or [""])[0], OFFICE_EXT)
                    body = f.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(body)
                    return True
                if u.path == "/api/docs":
                    lim = (q.get("limit") or ["0"])[0]
                    limit = int(lim) if len(lim) <= 9 and lim.isascii() and lim.isdigit() else 0
                    rev = (q.get("rev") or [""])[0]
                    fresh = (q.get("fresh") or [""])[0] == "1"
                    view = (q.get("view") or [""])[0]
                    if view == "catalog":
                        payload = docs_catalog(rev)
                    elif view in ("tree", "recent"):
                        payload = docs_browse((q.get("library") or [""])[0], (q.get("dir") or [""])[0],
                                              recent=view == "recent", limit=limit or 200, rev=rev, fresh=fresh)
                    else:
                        payload = docs_api(rev, fresh, min(limit, 5000))
                    self._json(200, payload)
                elif u.path == "/api/search":   # 横断検索（24_search.py の search_all）
                    self._json(200, search_all((q.get("q") or [""])[0]))
                elif u.path == "/api/docs/search":   # 資料の本文の検索（12_docs.py の docs_search）
                    self._json(200, docs_search((q.get("q") or [""])[0], (q.get("meta") or [""])[0] == "1",
                                                projects=tuple(q.get("project") or ()),
                                                header_only=(q.get("head") or [""])[0] == "1"))
                elif u.path == "/api/code":   # コードの変更（最後のコミットから）・履歴・コミットごとの差分（読むだけ）
                    try:
                        self._code_api(q)
                    except (PermissionError, FileNotFoundError, OSError):
                        raise
                    except Exception as ex:   # git の失敗・指定の誤り
                        self._json(400, {"error": str(ex)})
                elif u.path == "/api/launcher":
                    import launcher_apps, launcher_home
                    merged = launcher_merged()
                    its = launcher_items(merged)
                    auto = launcher_home.auto_items(its, GEN, include_hidden=True)
                    if any(a["id"] not in load_icons() for a in auto if not a.get("hidden")):
                        threading.Thread(target=refresh_icons_bg, daemon=True).start()   # 新しく見つけたアプリのアイコンを裏で取る
                    self._json(200, {"launcher": merged, "icons": load_icons(), "missing": launcher_home.mac_missing(its) if launcher_home.IS_MAC else launcher_apps.missing_apps(its),
                                     "usage": launcher_home.load_usage(GEN), "auto": auto})
                elif u.path == "/api/launcher/apps":   # スタートメニューのアプリを探す（追加の画面から）
                    import launcher_apps
                    try:
                        self._json(200, {"apps": launcher_apps.search((q.get("q") or [""])[0])})
                    except Exception as ex:
                        self._json(200, {"apps": [], "error": str(ex)})
                elif u.path == "/api/versions":
                    self._json(200, {"versions": load_versions()})
                elif u.path in ("/api/claude", "/api/toolbox"):
                    if u.path == "/api/claude" and q.get("allowances") == ["1"]:
                        import allowance_overview
                        enabled = (load_profile().get("preferences") or {}).get("notify_ai_allowance") is True
                        if q.get("switch") == ["1"]:
                            import ai_auto_switch
                            self._json(200, {"groups": ai_auto_switch.snapshot(GEN) if enabled else {},
                                             "agents": chat_agents() if enabled else []})
                            return True
                        import ai_allowance_watch
                        self._json(200, {"rows": allowance_overview.snapshot(GEN) if enabled else [],
                                         "watch": ai_allowance_watch.health(GEN) if enabled else {"state": "off"}})
                        return True
                    ag = (q.get("agent") or [""])[0]
                    toolbox = u.path == "/api/toolbox" or q.get("view") == ["toolbox"]
                    if toolbox and not ag:
                        import harness
                        try:
                            hs = harness.status(ROOT)
                        except Exception as ex:
                            hs = {"error": str(ex)}
                        self._json(200, {"tabs": agent_tabs(), "harness": hs})
                        return True
                    if ag == "codex" or (ag and ag.startswith("codex-") and ag != "codex-api"):
                        if chat_agent_adapter(ag) is None:
                            self._json(404, {"error": "Codex 接続が見つかりません"})
                            return True
                        if q.get("plan") == ["1"]:
                            self._json(200, codex_plan(ag))
                            return True
                        overview = codex_overview(ag)
                    else:
                        from antigravity_accounts import STORE
                        if ag == "antigravity" or STORE.owns(ag):
                            overview = antigravity_overview(ag)
                        else:
                            overview = bridge_api_overview() if ag == "codex-api" else claude_overview(ag or "claude")
                    if toolbox:
                        overview = {k: overview[k] for k in ("skills", "scopes")}
                    self._json(200, overview)
                elif u.path == "/api/review-quick":   # one-minute review: today's planned tasks (parts/35_quick_review.py)
                    self._json(200, quick_review_list())
                elif u.path == "/api/overdue":   # overdue triage suggestions (parts/32_overdue.py)
                    self._json(200, overdue_list())
                elif u.path == "/api/deps":
                    self._json(200, deps_status(force=(q.get("refresh") or [""])[0] == "1"))
                elif u.path == "/api/apps":
                    import installed_apps
                    self._json(200, installed_apps.load(installed_apps.inventory_path(GEN)))
                elif u.path == "/api/pc":   # PC の状態を読む（数秒）
                    import pc_health
                    self._json(200, pc_health.status())
                elif u.path == "/api/ics":
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                    else:
                        try:
                            args = ((q.get(key) or [""])[0] for key in ("start", "end", "tz"))
                            state = ics_feeds.view(*args)
                        except (ValueError, OSError):
                            self._json(400, {"error": "購読カレンダーを読み込めませんでした"})
                        else:
                            self._json(200, state)
                elif u.path == "/api/google-calendar":
                    import google_calendar
                    try:
                        first, stop, zone = ((q.get(k) or [""])[0] for k in ("start", "end", "tz"))
                        self._json(200, google_calendar.calendar_range(GEN, first, stop, zone))
                    except ValueError as ex:
                        self._json(400, {"error": str(ex)})
                elif u.path == "/api/google-calendar/links":
                    return self._calendar_links({"event": (q.get("event") or [""])[0]})
                elif u.path == "/api/licenses":   # 「DayShirube 版」→ ライセンス: 本体の LICENSE と THIRD_PARTY_NOTICES.md（部品のライセンス文は /vendor/ の静的ファイル）
                    self._json(200, {n: (APP / f).read_text(encoding="utf-8") if (APP / f).is_file() else ""
                                     for n, f in (("license", "LICENSE"), ("notices", "THIRD_PARTY_NOTICES.md"))})
                elif u.path == "/api/start":
                    agent = (q.get("agent") or [""])[0]
                    self._json(200, start_ai_status(agent) if agent else start_overview())
                elif u.path == "/api/health":   # 起動の確かめと、新しいコードへの切り替え待ち（画面の上の知らせ。server-update.js）
                    import autoreload
                    self._json(200, {**_startup_identity(), "reload": autoreload.state(),
                                     "app_update": updater.status() if updater and self._term_ok() else None,
                                     "chats": sum(1 for job in CHAT_JOBS.copy().values() if not job["done"])})
                elif u.path == "/api/codex/folder":
                    self._json(200, codex_folder_settings((q.get("project") or [""])[0], (q.get("session") or [None])[0], (q.get("folder") or [""])[0]))
                elif u.path == "/api/cli-updates":   # versions of the AI CLIs (tools/cli_updates.py)
                    import cli_updates
                    local = self._term_ok()
                    self._json(200, {agent: {**row, "allowed": local} for agent, row in cli_updates.overview(GEN).items()})
                elif u.path == "/api/agent-setup":
                    ag = (q.get("agent") or ["claude"])[0]
                    self._json(200, agent_setup_status(ag, self._term_ok()))
                elif u.path == "/api/mobile-connection":
                    import remote
                    self._json(200, remote.mobile_connection(ws=ROOT))
                elif u.path == "/api/remote":   # スマホから開く（入口・Relay・端末。tools/remote.py）
                    import remote
                    self._json(200, remote.status(ROOT))
                elif u.path == "/api/account":   # アカウントとプラン（DayShirube Cloud。tools/account.py）
                    if not self._local_ok():
                        self._json(403, {"error": "forbidden"})
                    else:
                        import account
                        read = account.public_plans if q.get("plans") == ["1"] else (
                            account.trial_usage if q.get("usage") == ["1"] else account.status)
                        self._json(200, read(ROOT))
                elif u.path == "/api/settings":   # 設定画面（今は AI とデータ。tools/settings.py）
                    self._json(200, settings_overview())
                elif u.path == "/api/chat/stream":   # 返事待ち（SSE）。届いた分をすぐ送る。画面は失敗したら /api/chat?job= の問い合わせに戻る
                    if not self._local_ok():
                        self._json(403, {"error": "forbidden"})
                    else:
                        self._chat_stream((q.get("job") or [""])[0], int((q.get("since") or ["0"])[0]))
                elif u.path == "/api/chat":
                    if q.get("ai_history"):
                        if not self._term_ok():
                            self._json(403, {"error": "forbidden"})
                            return True
                        import ai_history
                        if q.get("effect_source"):
                            import skill_effects
                            self._json(200, skill_effects.source(ROOT, q["effect_source"][0],
                                                               q.get("key", [""])[0], _chat_history_parts))
                        elif q.get("effects"):
                            import skill_effects
                            self._json(200, skill_effects.report(ROOT, q.get("agent", [""])[0], q.get("area", [""])[0], growth_folders()))
                        elif q.get("decision"):
                            self._json(200, ai_history.source(DATA, q["decision"][0], _chat_history_parts))
                        elif q.get("skill_version"):
                            import skill_versions
                            self._json(200, skill_versions.preview(ROOT, growth_folders(), q["skill_version"][0]))
                        else:
                            import skill_versions
                            live = {key for key, job in list(CHAT_JOBS.items()) if not job["done"]}
                            snapshot = ai_history.snapshot(ROOT, live)
                            try:
                                snapshot["skills"] = skill_versions.versions(ROOT, growth_folders())
                            except (OSError, ValueError, TypeError, KeyError):
                                snapshot["warning"] = True
                            self._json(200, snapshot)
                        return True
                    elif q.get("job"):
                        try:
                            since = int((q.get("since") or ["0"])[0])
                        except ValueError:
                            self._json(400, {"error": "since must be an integer"})
                            return True
                        try:
                            status = chat_poll(q["job"][0], since, local_controls=self._term_ok())
                        except ValueError as ex:
                            self._json(404, {"error": str(ex)})
                        else:
                            self._json(200, status)
                    elif q.get("bot_requests"):
                        self._json(200, chat_bot_request_status(q["bot_requests"]))
                    elif q.get("handoff"):
                        self._json(200, chat_handoff_draft(q["handoff"][0], (q.get("agent") or [None])[0]))
                    elif q.get("outside"):   # what outside text the conversation has read (tools/chat_outside.py)
                        import chat_outside
                        self._json(200, {"outside": chat_outside.status(ROOT, _chat_thread_id(q["outside"][0]))})
                    elif q.get("cache"):   # キャッシュ（Claude は残り時間、Codex は前回の効いた割合。tools/chat_cache.py）
                        import chat_cache, codex_stats
                        seg = _chat_segments(_chat_thread_id(q["cache"][0]))[-1]
                        ag = seg.get("agent") or "claude"
                        import codex_accounts
                        account = chat_agent_adapter(ag)
                        home = account.home if isinstance(account, codex_accounts.ManagedCodex) else codex_stats.codex_home() if ag == "codex" else None
                        self._json(200, {"agent": ag, "cache": chat_cache.claude_cache(claude_home_of(ag) / "projects", seg["native"]) if is_claude_agent(ag)
                                         else chat_cache.codex_cache(home, seg["native"]) if home else None})
                    elif q.get("session"):
                        self._json(200, {"history": chat_history(q["session"][0], (q.get("through") or [None])[0])})
                    elif q.get("apps"):   # background commands that outlive their reply (tools/chat_held.py)
                        self._json(200, {"apps": chat_apps(), "running": [run["session"] for run in chat_running()]})
                    elif q.get("limits") == ["codex"]:
                        self._json(200, {"limits": codex_usage_limits((q.get("agent") or ["codex"])[0])})
                    else:
                        claude_rows, reading = claude_sessions_ready()
                        self._json(200, {"sessions": chat_all_sessions(claude_rows), "reading": reading, "limits": _json_load(CLAUDE_LIMITS, None), "running": chat_running(), "apps": chat_apps(), "cli": bool(_claude_bin()), "agents": chat_agents(), "default_mode": chat_default_mode(), "ask_mode": chat_ask_mode(),
                                         "development_project": _chat_development_project() if self._term_ok() else None})
                elif u.path == "/api/minutes":
                    self._json(200, list_minutes())
                elif u.path == "/api/person":   # 人の時間の流れ: 議事録・メモ・日々の計画に名前が出たところ（tools/people_index.py）
                    import people_index
                    minutes = list_minutes()["minutes"]
                    extra = {}
                    if q.get("person"):
                        import packs
                        import people_followup
                        if packs.active(ROOT, "people"):
                            try:
                                extra = people_followup.detail(DATA, q["person"][0], minutes, load_projects())
                            except (ValueError, OSError, yaml.YAMLError):
                                extra = {"followupError": True}
                    self._json(200, {**extra, "items": people_index.timeline(q.get("name") or [], minutes, MEMO_DIR, DATA / "daily"),
                                     "last": people_index.last_minutes(q.get("name") or [], minutes)})
                elif u.path == "/api/activity":   # その日の実績: AI と作業していた時間帯（今日タブの右の列。tools/activity.py）
                    self._json(200, {"blocks": day_activity_blocks(to_date((q.get("date") or [""])[0] or dt.date.today().isoformat()))})
                elif u.path == "/api/pack-release-card":
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                        return True
                    import chat_development, pack_release_card
                    try:
                        source = chat_development.source(APP, work_folders())
                        if not source:
                            raise ValueError("no development checkout")
                        card = pack_release_card.load(source, q.get("report", [""])[0], q.get("sha256", [""])[0])
                    except (ValueError, OSError, RecursionError):
                        self._json(404, {"error": "report unavailable"})
                    else:
                        self._json(200, card)
                elif u.path == "/api/pack-catalog":   # パックの置き場の一覧（tools/pack_catalog.py。?cached=1 で控えだけ）
                    import pack_catalog, pack_revoke
                    held = net_quiet() and q.get("asked") != ["1"]   # opening the page is not a request to connect
                    listed = pack_catalog.listing(ROOT, refresh=(q.get("cached") or [""])[0] != "1" and not held)
                    revoke = pack_revoke.apply(ROOT)   # withdrawn packs stop here too (docs/pack-safety.md ③)
                    if revoke["changed"]:
                        with _BACKUP_LOCK:
                            build_app()
                            backup("画面: 取り下げられたパックを反映")
                    self._json(200, listed | {"urls": pack_catalog.catalogs(ROOT), "revoke": revoke, "held": held})
                elif pack_hook("get", u.path):   # 入っているパックの API（/api/learning など。packs/<id>/server.py）
                    self._json(200, pack_hook("get", u.path)(q))
                elif u.path == "/api/chat-waiting":   # the phone's "Waiting on you" (tools/phone_waiting.py)
                    self._json(200, phone_waiting_status())
                elif u.path == "/api/notify-history":
                    self._json(200, notify_history_status())
                elif u.path == "/api/notify":   # 計画の通知（OS の通知）の状態
                    self._json(200, notify_status())
                elif u.path == "/api/bots":   # AI の bot の一覧・受信箱（?bot=<id> でその bot との会話も）（parts/27_bots.py）
                    self._json(200, bots_status((q.get("bot") or [None])[0]))
                elif u.path == "/api/network":   # where this PC connects (parts/43_network.py)
                    self._json(200, network_status())
                elif u.path == "/api/routines":   # work that starts by itself (parts/42_routines.py)
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                    else:
                        self._json(200, routines_status())
                elif u.path == "/api/loose-ends":   # conversations that stopped halfway (parts/52_loose_ends.py)
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                    else:
                        self._json(200, loose_ends_status())
                elif u.path == "/api/spare":   # work for spare quota (parts/38_spare_queue.py)
                    self._json(200, spare_status())
                elif u.path == "/api/work":   # what is running now and what finished today (tools/work_now.py)
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                        return True
                    import time
                    import work_now
                    now = time.time()
                    # The board (?links=1) wants the task of each conversation; the panel wants the change history.
                    more = {"links": work_now.links(GEN, DATA, now)} if q.get("links") == ["1"] else {"operations": operations_store().recent()}
                    self._json(200, {**work_now.snapshot(GEN, now, manager=_BOTS, queue=_SPARE, jobs=work_job_running()), **more})
                elif u.path == "/api/work-job":   # work handed over from a task (tools/work_job_desk.py)
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                    else:
                        self._json(200, work_job_status((q.get("task") or [""])[0]))
                elif u.path == "/api/task-sync":   # projects shared between the person's PCs (tools/task_sync_desk.py)
                    if not self._term_ok():
                        self._json(403, {"error": "forbidden"})
                    else:
                        self._json(200, task_sync_status(q.get("there") == ["1"]))
                elif u.path == "/api/slack":   # 設定の「連携」の Slack の状態
                    self._json(200, slack_api())
                elif u.path == "/api/secrets":   # 秘密の保管庫の一覧（値は返さない）と、生の秘密の見分け方（貼り付けの検出用）
                    import secrets_vault
                    self._json(200, {"secrets": secrets_vault.listing(DATA, MEMO_DIR), "patterns": secrets_vault.PATTERNS, "lock": secrets_vault.lock_state(DATA)})
                elif u.path == "/api/skills":   # 外のスキル: 取り込んだ一覧とおすすめ。?src= で出どころの中を探す（tools/skill_import.py）
                    import skill_import
                    fs = [str(f["path"]) for f in work_folders()]
                    src = (q.get("src") or [""])[0]
                    try:
                        res = skill_import.screen_scan(ROOT, fs, src) if src else {"installed": skill_import.installed(ROOT, fs), "recommended": skill_import.RECOMMENDED}
                    except Exception as ex:
                        res = {"error": str(ex)}
                    self._json(200, res)
                elif u.path == "/api/skill-grow":
                    if self.headers.get("X-Focus") != "1":
                        self._json(403, {"error": "forbidden"})
                    else:
                        try:
                            self._json(200, {"skills": skill_grow.overview(ROOT, growth_folders()), "auto": skill_grow.auto_history(ROOT)})
                        except (OSError, ValueError) as ex:
                            self._json(400, {"error": str(ex)})
                elif u.path == "/api/memos":
                    self._json(200, {"memos": list_memos(), "templates": memo_templates()})
                elif u.path == "/api/recordings":   # 会議の録音・録画の一覧（22_recordings.py）
                    self._json(200, rec_list())
                elif u.path == "/api/memo":
                    import memo_versions   # 版の履歴（?history=1・?v=<版>）とコメント
                    mid = (q.get("id") or [""])[0]
                    m = read_memo(_memo_path(mid))
                    if q.get("history") == ["1"]:
                        self._json(200, {"id": m["id"], "versions": memo_versions.versions(MEMO_DIR, m["id"])})
                    elif q.get("v"):
                        self._json(200, {"id": m["id"], **memo_versions.version(MEMO_DIR, m["id"], q["v"][0])})
                    else:
                        self._json(200, {"id": m["id"], "meta": _jsonable(memo_visible_meta(m["meta"])), "text": m["body"].rstrip("\n"),
                                         "comments": memo_versions.comments(MEMO_DIR, m["id"])})
                else:
                    raw = (q.get("path") or [""])[0]
                    import drawio
                    if drawio.is_drawio(raw):   # draw.io の図（tools/drawio.py）
                        f = doc_drawio_path(raw)
                        if q.get("assets") == ["1"]:   # エディタの左の一覧に出す素材庫
                            self._json(200, {"libraries": drawio.library(drawio_asset_dirs(f))})
                            return True
                        self._json(200, {"path": str(f), **drawio.read(f), "editable": doc_editable(f),
                                         "mtime": dt.datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d %H:%M")})
                        return True
                    try:
                        f = doc_safe_path(raw, DOC_EXT | CODE_VIEW_EXT)
                        editable = doc_editable(f)
                    except PermissionError:
                        f = installed_skill_path(raw) or (doc_outside_path(raw) if self._term_ok() else None)
                        if f is None:
                            raise
                        editable = False
                    code = f.suffix.lower() in CODE_VIEW_EXT
                    if code and f.stat().st_size > CODE_MAX_BYTES:
                        raise OSError("大きすぎるファイルです（2MB まで）")
                    self._json(200, {"path": str(f), "text": f.read_text(encoding="utf-8", errors="replace"), "editable": editable, "kind": "code" if code else "md",
                                     "mtime": dt.datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d %H:%M")})
            except PermissionError as ex:
                self._json(403, {"error": str(ex)})
            except (FileNotFoundError, OSError) as ex:
                self._json(404, {"error": str(ex)})
            return True

        def _calendar_links(self, req: dict) -> bool:
            import google_calendar
            try:
                action = req.get("action", "")
                target = None
                if action:
                    kind, value = req.get("kind"), req.get("target")
                    if kind not in ("doc", "note") or not isinstance(value, str) or not value:
                        raise ValueError("ノートか資料を選んでください")
                    target = {"kind": kind, "target": value}
                    if action == "add":
                        if kind == "note":
                            notes = pack_hook("payload", "learning")   # 学習パックのノート（外していれば無い）
                            subject = next((s for s in (notes()["subjects"] if notes else []) if s["subject"] == value), None)
                            if subject is None:
                                raise ValueError("ノートが見つかりません")
                            target["title"] = subject["title"]
                        else:
                            doc = doc_safe_path(value, DOC_EXT | PDF_EXT | HTML_EXT | CODE_EXT)
                            target.update(target=str(doc), title=_doc_title(doc) if doc.suffix.lower() in DOC_EXT else doc.name)
                links = google_calendar.event_links(GEN, req.get("event"), action, target)
                self._json(200, {"links": links})
            except (ValueError, PermissionError, FileNotFoundError) as ex:
                self._json(400, {"error": str(ex)})
            except OSError:
                self._json(500, {"error": "紐づけを読み書きできませんでした"})
            return True

        def _code_api(self, q) -> None:
            """/api/code: コードの変更・履歴・コミットの差分（tools/codeview.py。読むだけ）"""
            import codeview
            import codenotes
            act, arg = (q.get("action") or [""])[0], (lambda k: (q.get(k) or [""])[0])

            def diff_path(raw, must_exist=True):
                p = doc_safe_any(raw, must_exist=must_exist)
                if codenotes.is_secret(Path(raw)) or codenotes.is_secret(p):
                    raise PermissionError("秘密が入りうるファイルの差分は出せません")
                return p

            def visible(raw):
                try:
                    diff_path(str(raw), must_exist=False)
                    return True
                except PermissionError:
                    return False

            if act == "changes":
                res = codeview.changes(diff_path(arg("path")))
                res["files"] = [f for f in res["files"] if visible(f["path"])]
                if res.get("latest"):
                    res["latest"]["files"] = [f for f in res["latest"]["files"] if visible(f["path"]) and
                                              (not f["old_rel"] or visible(Path(res["repo"]) / f["old_rel"]))]
                self._json(200, res)
            elif act == "log":
                self._json(200, codeview.log(doc_safe_any(arg("path"))))
            elif act == "commit":
                res = codeview.commit(doc_safe_any(arg("path")), arg("sha"))
                res["files"] = [f for f in res["files"] if visible(f["path"]) and
                                (not f["old_rel"] or visible(Path(res["repo"]) / f["old_rel"]))]
                self._json(200, res)
            elif act == "branch":   # everything a pull request from this branch would contain (tools/pr_check.py)
                import pr_check
                res = pr_check.view(doc_safe_any(arg("path")))
                shown = [f for f in res["files"] if visible(f["path"]) and
                         (not f["old_rel"] or visible(Path(res["repo"]) / f["old_rel"]))]
                self._json(200, {**res, "files": shown, "hidden": len(res["files"]) - len(shown)})
            elif act == "branch-file":
                import pr_check
                at = doc_safe_any(arg("path"))
                top = codeview.repo_root(at)
                if not top:
                    raise FileNotFoundError("Git のリポジトリではありません")
                for r in filter(None, (arg("rel"), arg("old_rel"))):
                    diff_path(str(top / r), must_exist=False)
                self._json(200, pr_check.file_between(at, arg("from"), arg("to"), arg("rel"), arg("old_rel") or None))
            elif act == "file":   # path = リポジトリの中の何か（開いているファイル）、rel = 見たいファイル
                top = codeview.repo_root(doc_safe_any(arg("path")))
                if not top:
                    raise FileNotFoundError("Git のリポジトリではありません")
                for r in filter(None, (arg("rel"), arg("old_rel"))):
                    diff_path(str(top / r), must_exist=False)
                self._json(200, codeview.file_at(top, arg("sha"), arg("rel"), arg("old_rel") or None))
            elif act in ("outline", "note"):   # コードの構造（アウトライン）と AI の説明（tools/codenotes.py）
                p = doc_safe_any(arg("path"))
                kind = "dir" if p.is_dir() else "file"
                res = codenotes.note_get(GEN, p, kind)
                if kind == "file":
                    res["outline"] = codenotes.outline(p)
                    res["secret"] = codenotes.is_secret(p)
                else:
                    res["items"] = codenotes.folder_items(p)
                    top = codeview.repo_root(p)
                    res["root"] = str(top) if top and visible(top) else None
                self._json(200, res)
            elif act in ("ai_session", "ai_file", "ai_for"):   # AI（Claude Code）の会話ごとの変更（tools/ai_edits.py。~/.claude を読むだけ）
                import ai_edits, chat_edits
                if act != "ai_for":   # 引き継ぎで AI が替わった会話は、区間ごとの記録をまとめる（tools/chat_edits.py。Codex は tools/codex_edits.py の記録）
                    sid = arg("session")
                    claude_ids, codex_ids = _chat_edit_sources(sid)
                if act == "ai_session":
                    res = chat_edits.session(CHAT_LOGS, sid, claude_ids, codex_ids)
                    res["files"] = [f for f in res["files"] if visible(f["path"])]
                    paths = {f["path"] for f in res["files"]}
                    res["edits"] = [e for e in res["edits"] if e["path"] in paths]
                    self._json(200, res)
                elif act == "ai_file":
                    f = diff_path(arg("path"), must_exist=False)
                    self._json(200, chat_edits.file_diff(CHAT_LOGS, sid, str(f), claude_ids, codex_ids))
                else:   # このファイルを直した会話（新しい順）
                    f = str(doc_safe_any(arg("path")))
                    ss = [{"id": o["id"], "title": o.get("title"), "first": o.get("first"), "end": o.get("end"), "start": o.get("start"), "count": o["edits"][f], "files": len(o["edits"])}
                          for o in claude_sessions_all() if f in (o.get("edits") or {})]
                    self._json(200, {"path": f, "sessions": ss})
            else:
                self._json(400, {"error": "action が不明です"})

        def _bytes(self, code, body: bytes, mime: str, *, same_origin: bool = False):
            self.send_response(code)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            if same_origin:
                self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.end_headers()
            self.wfile.write(body)

        def _workspace_data(self, path: str) -> None:
            if self.headers.get("Sec-Fetch-Site") not in (None, "same-origin", "none"):
                raise PermissionError("forbidden")
            if path == "/api/data":
                if self.headers.get("X-Focus") != "1":
                    raise PermissionError("forbidden")
                recur_once()
                refresh_outputs()
                body = json.dumps({"data": app_payload()}, ensure_ascii=False).encode("utf-8")
                self._bytes(200, body, "application/json; charset=utf-8", same_origin=True)
            else:
                # HTTP ではモジュール専用にする。別サイトの通常の script には解釈できず、モジュールの読込には同一オリジンか CORS の許可が要る。
                body = b"export {};\n" + (GEN / "data.js").read_bytes()
                self._bytes(200, body, "text/javascript; charset=utf-8", same_origin=True)

        def _gen_or_ext(self) -> bool:
            """本体の app/ 以外から返すもの: 画面のデータ（/data.js）・アイコン（/icons/）・拡張のファイル（/ext/<id>/）"""
            import posixpath
            from urllib.parse import unquote, urlparse
            path = unquote(urlparse(self.path).path)
            try:
                # 古い app/data.js が残る大文字小文字を区別しないディスクでも、静的配信に落とさない。
                data_path = "/" + posixpath.normpath(path).lstrip("/").lower()
                if data_path in ("/data.js", "/api/data"):
                    self._workspace_data(data_path)
                elif path.startswith("/icons/"):
                    f = (ICON_DIR / path[len("/icons/"):]).resolve()
                    if ICON_DIR.resolve() not in f.parents:
                        raise PermissionError("icons の外")
                    mime = {".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".json": "application/json"}.get(f.suffix.lower(), "application/octet-stream")
                    self._bytes(200, f.read_bytes(), mime)
                elif path in ("/packs.js", "/packs.css"):   # 入っているパックの画面の JS・CSS（tools/packs.py の bundle）
                    import packs
                    js = path.endswith(".js")
                    body = packs.bundle(ROOT, "scripts" if js else "styles", safe=self._safe_page()).encode("utf-8")
                    self._bytes(200, body, "text/javascript; charset=utf-8" if js else "text/css; charset=utf-8")
                elif path.startswith("/skin/") and path.endswith(".css"):   # 設定の「見た目」で選んだ着せ替え（tools/packs.py の skin_css）
                    import packs
                    css = "" if self._safe_page() else packs.skin_css(ROOT, path[len("/skin/"):-len(".css")])   # safe mode keeps the standard look
                    self._bytes(200, css.encode("utf-8"), "text/css; charset=utf-8")
                elif path.startswith("/pack-doc/"):   # パックの説明に載せる画像・図・HTML（tools/packs.py の doc_file。HTML は CSP の sandbox の中）
                    import packs
                    if not self._local_ok():
                        raise PermissionError("forbidden")
                    pid, _, rel = path[len("/pack-doc/"):].partition("/")
                    body, mime, csp = packs.doc_file(ROOT, pid, rel)
                    self.send_response(200)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Content-Security-Policy", csp)
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(body)
                elif path.startswith("/pack-frame/"):   # 本体の外のパックの、枠の中の画面（tools/packs.py の frame_file。CSP で通信を止める）
                    import packs
                    if not self._local_ok():
                        raise PermissionError("forbidden")
                    pid, _, rel = path[len("/pack-frame/"):].partition("/")
                    body, mime, csp = packs.frame_file(ROOT, pid, rel)
                    total = len(body)
                    rng = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range") or "") if mime.startswith("video/") and total else None
                    if rng and (rng.group(1) or rng.group(2)):   # 動画の <video> がシークできるように、範囲の指定に応える
                        a = int(rng.group(1)) if rng.group(1) else max(0, total - int(rng.group(2)))
                        b = min(int(rng.group(2)), total - 1) if rng.group(1) and rng.group(2) else total - 1
                        if a > b:
                            self.send_response(416); self.send_header("Content-Range", f"bytes */{total}"); self.end_headers(); return True
                        body = body[a:b + 1]
                        self.send_response(206)
                        self.send_header("Content-Range", f"bytes {a}-{b}/{total}")
                    else:
                        self.send_response(200)
                    if mime.startswith("video/"):
                        self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Content-Security-Policy", csp)
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(body)
                elif path.startswith("/ext/"):
                    import extensions
                    if not self._local_ok():
                        raise PermissionError("forbidden")
                    ext_id, _, rel = path[len("/ext/"):].partition("/")
                    body, mime = extensions.static_file(ROOT, ext_id, rel)
                    self._bytes(200, body, mime)
                else:
                    return False
            except PermissionError as ex:
                self._json(403, {"error": str(ex)})
            except (FileNotFoundError, IsADirectoryError, NotADirectoryError):
                self._json(404, {"error": "not found"})
            return True

        def _ext_api(self, method: str) -> bool:
            """/api/version, /api/extensions, /api/extensions/check, /api/ext/<id>/<sub> (the api.py of an extension)"""
            from urllib.parse import parse_qs, urlparse
            u = urlparse(self.path)
            if u.path not in ("/api/version", "/api/extensions", "/api/extensions/check", "/api/extensions/review") and not u.path.startswith("/api/ext/"):
                return False
            if not self._local_ok() or self.headers.get("X-Focus") != "1":
                self._json(403, {"error": "forbidden"})
                return True
            import extensions
            try:
                if u.path == "/api/version":
                    self._json(200, _core_info())
                elif u.path == "/api/extensions/check":   # after an update: what may no longer fit. POST: the person has seen it
                    import core_edits
                    import extension_check
                    version, bridge = _core_info()["version"], sys.modules[__name__]
                    if method == "POST":
                        extension_check.mark_seen(ROOT, APP / "app", version)
                        core_edits.mark_seen(ROOT)
                        self._json(200, {"ok": True})
                    else:
                        self._json(200, {**extension_check.check(ROOT, APP / "app", version, bridge), "core_edits": core_edits.lost(APP, ROOT)})
                elif u.path == "/api/extensions/review":   # the code that waits for approval. POST: the person approved it on this PC
                    import extension_approval
                    items = extensions.list_extensions(ROOT)
                    if method == "POST":
                        origin = urlparse(self.headers.get("Origin") or "").netloc
                        if not self._term_ok() or origin != self.headers.get("Host"):
                            self._json(403, {"error": "改造の許可は、この PC の画面から操作してください"})
                            return True
                        req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                        if isinstance(req.get("close"), str):
                            extension_approval.close(ROOT, req["close"])
                            self._json(200, {"ok": True})
                            return True
                        wanted, hour = req.get("approve"), req.get("hour") or []
                        if not isinstance(wanted, dict) or not wanted or not all(isinstance(v, str) for v in wanted.values()):
                            raise ValueError("approve が必要です")
                        extension_approval.approve(ROOT, items, wanted, hour if isinstance(hour, list) else [])
                        self._json(200, {"ok": True})
                    else:
                        self._json(200, {"extensions": extension_approval.review(ROOT, items)})
                elif u.path == "/api/extensions":
                    self._json(200, {"extensions": extensions.list_extensions(ROOT), "api_version": extensions.API_VERSION, "dir": str(extensions.ext_root(ROOT))})
                else:
                    ext_id, _, sub = u.path[len("/api/ext/"):].partition("/")
                    body = None
                    if method == "POST":
                        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    self._json(200, extensions.call_api(ROOT, ext_id, method, sub, parse_qs(u.query), body, sys.modules[__name__]))
            except FileNotFoundError as ex:
                self._json(404, {"error": str(ex)})
            except Exception as ex:
                self._json(400, {"error": f"{type(ex).__name__}: {ex}"})
            return True

        def _chat_video(self) -> bool:
            from urllib.parse import parse_qs, urlparse
            u = urlparse(self.path)
            if u.path != "/api/chat-video":
                return False
            if not self._local_ok() or self.headers.get("Sec-Fetch-Site") == "cross-site":
                self._json(403, {"error": "forbidden"}); return True
            raw = (parse_qs(u.query).get("path") or [""])[0]
            try:
                file = chat_media.workspace_preview_path(raw, GEN, chat_media.VIDEO_MIME) or doc_safe_path(raw, chat_media.VIDEO_MIME)
                with file.open("rb") as fh:
                    size = os.fstat(fh.fileno()).st_size
                    try:
                        span = chat_media.video_range(self.headers.get("Range", ""), size)
                    except ValueError:
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{size}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return True
                    first, last = span or (0, size - 1)
                    remaining = last - first + 1
                    self.send_response(206 if span else 200)
                    self.send_header("Content-Type", chat_media.VIDEO_MIME[file.suffix.lower()])
                    self.send_header("Content-Length", str(remaining))
                    self.send_header("Accept-Ranges", "bytes")
                    if span:
                        self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
                    self.send_header("Cross-Origin-Resource-Policy", "same-origin")
                    self.send_header("Content-Security-Policy", "sandbox")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    fh.seek(first)
                    while remaining:
                        chunk = fh.read(min(remaining, 1024 * 1024))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except PermissionError:
                self._json(403, {"error": "forbidden"})
            except (OSError, ValueError):
                self._json(404, {"error": "not found"})
            return True

        def _rec_file(self) -> bool:
            """/rec-file/<id>: 録音・録画の再生とダウンロード（<audio>/<video> からなのでヘッダ検査なし。Range でシークできる）"""
            from urllib.parse import parse_qs, unquote, urlparse
            u = urlparse(self.path)
            if not u.path.startswith("/rec-file/"):
                return False
            if not self._local_ok():
                self._json(403, {"error": "forbidden"}); return True
            try:
                rid = unquote(u.path[len("/rec-file/"):])
                f, _ = _rec_paths(rid)
                part = (parse_qs(u.query).get("audio") or [""])[0]
                if part:   # only the sound, five minutes at a time (for turning it into text)
                    import recording_audio
                    body, last = recording_audio.audio_part(f, int(part))
                    self.send_response(200)
                    self.send_header("Content-Type", "audio/webm")
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Rec-Last", "1" if last else "0")
                    self.end_headers()
                    self.wfile.write(body)
                    return True
                total = f.stat().st_size
                a, b = 0, total - 1
                rng = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range") or "")
                if rng and total:
                    if rng.group(1):
                        a = int(rng.group(1)); b = int(rng.group(2)) if rng.group(2) else total - 1
                    else:
                        a = max(0, total - int(rng.group(2) or 0))
                    b = min(b, total - 1)
                    if a > b:
                        self.send_response(416); self.send_header("Content-Range", f"bytes */{total}"); self.end_headers(); return True
                self.send_response(206 if rng and total else 200)
                self.send_header("Content-Type", "video/webm" if rid.split("_")[-1].startswith("video") else "audio/webm")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(b - a + 1 if total else 0))
                if rng and total:
                    self.send_header("Content-Range", f"bytes {a}-{b}/{total}")
                if (parse_qs(u.query).get("dl") or [""])[0] == "1":
                    self.send_header("Content-Disposition", f'attachment; filename="{rid}.webm"')
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                with f.open("rb") as fh:
                    fh.seek(a); left = b - a + 1 if total else 0
                    while left > 0:
                        buf = fh.read(min(1024 * 1024, left))
                        if not buf:
                            break
                        self.wfile.write(buf); left -= len(buf)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except ValueError as ex:
                self._json(400, {"error": str(ex)})
            except (FileNotFoundError, OSError):
                self._json(404, {"error": "not found"})
            return True

        def _pc_monitor_api(self) -> bool:
            from urllib.parse import parse_qs, urlparse
            import sqlite3
            u = urlparse(self.path)
            if u.path != "/api/pc/monitor":
                return False
            if not self._term_ok() or not builtin_active("pc"):
                self._json(403, {"error": "forbidden"})
            elif monitor is None:
                self._json(404, {"error": "PC load monitoring is unavailable"})
            else:
                try:
                    query = parse_qs(u.query)
                    hours = int((query.get("hours") or ["1"])[0])
                    if hours not in pc_monitor.HOURS:
                        raise ValueError("Unsupported history range")
                    event_at = float(query["event"][0]) if "event" in query else None
                    if event_at is not None and not 0 < event_at < float("inf"):
                        raise ValueError("Invalid event time")
                    if "apps" in query and self.command == "GET":   # one sample at a time, as the reader moves over the graph
                        self._json(200, monitor.apps(float(query["apps"][0])))
                        return True
                    if self.command == "POST":
                        size = int(self.headers.get("Content-Length") or 0)
                        if not 0 < size <= 1024:
                            raise ValueError("Invalid monitor settings")
                        req = json.loads(self.rfile.read(size))
                        if not isinstance(req, dict) or type(req.get("enabled")) is not bool:
                            raise ValueError("Expected an enabled flag")
                        monitor.set_enabled(req["enabled"])
                    self._json(200, monitor.view(hours, event_at))
                except ValueError as ex:
                    self._json(400, {"error": str(ex)})
                except (OSError, sqlite3.Error):
                    self._json(500, {"error": "Could not access PC load history"})
            return True

        def _pc_disk_api(self) -> bool:
            """What fills the disk (tools/pc_disk.py). Folder names stay on this computer: never through the remote entrance."""
            from urllib.parse import parse_qs, urlparse
            u = urlparse(self.path)
            if u.path != "/api/pc/disk":
                return False
            if not self._term_ok() or not builtin_active("pc"):
                self._json(403, {"error": "forbidden"})
                return True
            try:
                query = parse_qs(u.query)
                disk = disks.get((query.get("drive") or [""])[0])
                if disk is None:
                    raise ValueError("Unknown drive")
                if self.command == "POST":
                    size = int(self.headers.get("Content-Length") or 0)
                    if not 0 < size <= 8192:
                        raise ValueError("Invalid disk request")
                    req = json.loads(self.rfile.read(size))
                    if req.get("action") == "scan":
                        disk.start()
                    elif req.get("action") == "reveal":
                        disk.reveal(str(req.get("path") or ""))
                    elif req.get("action") == "keep" and type(req.get("on")) is bool:
                        disk.keep(str(req.get("path") or ""), req["on"])
                    elif req.get("action") == "auto" and type(req.get("on")) is bool:
                        disk.choices.set_auto(req["on"])
                    else:
                        raise ValueError("Unknown action")
                self._json(200, disk.view((query.get("path") or [""])[0]))
            except (ValueError, AttributeError) as ex:
                self._json(400, {"error": str(ex)})
            except OSError:
                self._json(500, {"error": "Could not read the disk usage"})
            return True

        def _inactive_feature(self):
            from urllib.parse import urlparse
            path = urlparse(self.path).path
            owner = {"/api/pc": "pc", "/api/apps": "pc", "/api/launcher": "pc", "/api/slack": "bots",
                     "/api/people": "people", "/api/memos": "memo", "/api/memo": "memo",
                     "/api/minutes": "memo", "/api/minutes/trash": "memo"}.get(path)
            if path.startswith("/api/memo-img/"):
                owner = "memo"
            return owner and not builtin_active(owner)

        def do_GET(self):
            if self._inactive_feature():
                return self._json(404, {"error": "パックは停止中です"})
            if self._chat_video() or self._rec_file():
                return
            if self._pc_monitor_api() or self._pc_disk_api() or self._gen_or_ext() or self._ext_api("GET"):
                return
            if self._doc_api():
                return
            self._own_screen = True
            return super().do_GET()

        def do_POST(self):
            # 他サイトからの書き込みを防ぐ: 独自ヘッダ必須（ブラウザはプリフライトになり、ここでは応答しない）
            if self.headers.get("X-Focus") != "1":
                return self._json(403, {"error": "forbidden"})
            # Headers can be copied by any local program, so approvals and secrets also check which program is calling
            import screen_caller
            if screen_caller.guarded(self.path) and not screen_caller.allowed(self.client_address[1], self.server.server_address[1]):
                return self._json(403, {"error": screen_caller.REFUSED})
            if self._inactive_feature():
                return self._json(404, {"error": "パックは停止中です"})
            if self.path == "/api/pack-data":
                if not self._term_ok() or self.headers.get("X-Screen-AI"):
                    return self._json(403, {"error": "forbidden"})
                import pack_data
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                    req = json.loads(self.rfile.read(length)) if 0 < length <= 2048 else None
                    if not isinstance(req, dict):
                        raise ValueError("invalid request")
                    with _BACKUP_LOCK:
                        result = pack_data.manage(ROOT, req)
                        if req.get("action") == "delete":
                            backup("画面: パックの専用記録を削除")
                except (ValueError, OSError, TypeError):
                    return self._json(400, {"error": "記録を確認できません。再読み込みしてください"})
                if req.get("action") != "export":
                    return self._json(200, result)
                with result:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", str(os.fstat(result.fileno()).st_size))
                    self.end_headers()
                    self.copyfile(result, self.wfile)
                return
            if self.path == "/api/usage-metrics":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import usage_metrics
                    size = int(self.headers.get("Content-Length") or 0)
                    req = json.loads(self.rfile.read(size)) if 0 < size <= 128 else {}
                    return self._json(200, usage_metrics.handle(req.get("action"), ROOT, req.get("audience")))
                except Exception:
                    return self._json(400, {"error": "metrics unavailable"})
            if self.path == "/api/phone-ai":
                if self.headers.get("X-Bridge-Remote") not in ("1", "limited"):
                    return self._json(403, {"error": "forbidden"})
                try:
                    size = int(self.headers.get("Content-Length") or 0)
                    if not 0 < size <= 256000:
                        raise ValueError("invalid size")
                    device, data = json.loads(self.rfile.read(size))
                    result = phone_requests.handle(device, data)
                except (ValueError, TypeError, RecursionError):
                    return self._json(400, {"error": "invalid_request"})
                return self._json(200, result)
            if self.path == "/api/chat-visuals":
                if not self._term_ok() or self.headers.get("X-Screen-AI"):
                    return self._json(403, {"error": "forbidden"})
                import chat_visuals
                try:
                    size = int(self.headers.get("Content-Length") or 0)
                    if size > chat_visuals.MAX_BYTES:
                        return self._json(413, {"error": "too_large"})
                    req = json.loads(self.rfile.read(size)) if size > 0 else None
                    result = chat_visuals.manage(DATA, req)
                except (ValueError, RecursionError) as exc:
                    code = str(exc) if str(exc) in ("sensitive", "too_large") else "invalid"
                    return self._json(400, {"error": code})
                except OSError:
                    return self._json(500, {"error": "unavailable"})
                return self._json(200, result)
            if self.path == "/api/web-library":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    size = int(self.headers.get("Content-Length") or 0)
                    req = json.loads(self.rfile.read(size)) if 0 < size <= 16384 else None
                except (ValueError, UnicodeError):
                    req = None
                if not isinstance(req, dict):
                    return self._json(400, {"error": "bad request"})
                import web_library
                try:
                    return self._json(200, web_library.change(DATA, GEN, req))
                except ValueError as exc:
                    return self._json(400, {"error": str(exc)})
                except OSError:
                    return self._json(500, {"error": "could not save"})
            if self.path == "/api/ics":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    size = int(self.headers.get("Content-Length") or 0)
                    if not 0 < size <= 32768:
                        return self._json(400, {"error": "操作が不明です"})
                    req = json.loads(self.rfile.read(size))
                    if not isinstance(req, dict):
                        return self._json(400, {"error": "操作が不明です"})
                except (ValueError, UnicodeError):
                    return self._json(400, {"error": "操作が不明です"})
                try:
                    return self._json(200, ics_feeds.change(req))
                except ValueError as exc:
                    return self._json(400, {"error": str(exc)})
                except OSError:
                    return self._json(400, {"error": "購読設定を保存できませんでした"})
            if self.path == "/api/google-calendar/links":
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if not isinstance(req, dict) or req.get("action") not in ("add", "remove"):
                        raise ValueError("操作が不明です")
                except ValueError as ex:
                    return self._json(400, {"error": str(ex)})
                return self._calendar_links(req)
            if self.path == "/api/google-calendar/push":   # 時間割を Google カレンダーへ書き出す（画面の「時間割を書き出す」）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    r = gcal_push(dt.date.fromisoformat(str(req.get("day"))))
                except (ValueError, TypeError, AttributeError):
                    return self._json(400, {"error": "日付が不正です"})
                return self._json(200, {**r, "text": gcal_push_text(r)})
            if self._pc_monitor_api() or self._pc_disk_api() or self._ext_api("POST"):
                return
            if self.path == "/api/people":   # people screen: add / update a person, record / remove a talk (tools/people_edit.py)
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import people_edit
                    length = int(self.headers.get("Content-Length") or 0)
                    if not 0 < length <= 65536:
                        raise ValueError("入力が長すぎます")
                    req = json.loads(self.rfile.read(length))
                    if not isinstance(req, dict):
                        raise ValueError("入力を読めませんでした")
                    action = req.get("action")
                    with _BACKUP_LOCK:
                        if action == "add":
                            result = {"key": people_edit.add_person(DATA, req)}
                        elif action == "update":
                            result = {"changed": people_edit.update_person(DATA, str(req.get("key") or ""), req)}
                        elif action == "talk":
                            result = people_edit.add_contact(DATA, req)
                        elif action == "followup":
                            import people_followup
                            import packs
                            if not packs.active(ROOT, "people"):
                                raise ValueError("メンバーを有効にしてください")
                            result = people_followup.change(DATA, req)
                        elif action == "untalk":
                            result = people_edit.remove_contact(DATA, str(req.get("id") or ""))
                        else:
                            raise ValueError("操作を選び直してください")
                        refresh_outputs()
                        backup("画面: メンバーを更新")
                    return self._json(200, {"result": result, "data": app_payload()})
                except (ValueError, OSError, yaml.YAMLError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/personal-schedule":
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import personal_schedule
                    length = int(self.headers.get("Content-Length") or 0)
                    if not 0 < length <= 8192:
                        raise ValueError("予定の入力が長すぎます")
                    req = json.loads(self.rfile.read(length))
                    with _BACKUP_LOCK:
                        task_ids = {t["id"] for project in load_projects() for t in project["tasks"]}
                        schedule = personal_schedule.change(DATA, req, task_ids)
                        build_app()
                        backup("画面: 自分時間の予定を更新")
                    return self._json(200, {"schedule": schedule})
                except (ValueError, OSError, yaml.YAMLError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/code-note":  # コードの説明を AI に作らせる（裏で動かす。結果は .bridge/code-notes/）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import codenotes
                    import codeview
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    p = doc_safe_any(str(req.get("path") or ""))
                    if p.is_file():
                        p = doc_safe_path(str(p), DOC_EXT | CODE_EXT)
                        if p.stat().st_size > CODE_MAX_BYTES:
                            raise OSError("大きすぎるファイルです（2MB まで）")
                    return self._json(200, codenotes.note_make(GEN, p, "dir" if p.is_dir() else "file", _claude_bin(), codeview.repo_root(p)))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/launch":  # データは書き換えない（編集モードがオフでも使える）。Host も検査
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    import launcher_home
                    if req.get("project") is not None:
                        done = launch_project_link(str(req["project"]), int(req.get("link", -1)), req.get("folder"))
                        launcher_home.record(GEN, f"link:{req['project']}:{int(req.get('link', -1))}")
                        return self._json(200, {"launched": done})
                    done = launch(str(req.get("id") or ""))
                    launcher_home.record(GEN, str(req.get("id")))
                    return self._json(200, {"launched": done})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/account":  # アカウントにつなぐ・外す・プランを読み直す（tools/account.py）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import account
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") == "desktop" and self.headers.get("X-Bridge-Remote"):
                        return self._json(403, {"error": "forbidden"})
                    res = account.action(ROOT, {**req, "serve_port": port})
                    if req.get("action") == "developer":
                        build_app()   # サイドバーの下のアイコン（D.profile）を新しくする
                    return self._json(200, res)
                except (OSError, ValueError, RuntimeError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/remote":  # スマホから開く: 入れる・切る・端末の登録のコード・無効化（tools/remote.py）
                # Never from a phone: approving a registration must happen on this PC (tools/remote_approve.py).
                if not self._local_ok() or self.headers.get("X-Bridge-Remote"):
                    return self._json(403, {"error": "forbidden"})
                try:
                    import remote
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, remote.action(ROOT, {**req, "serve_port": port}))
                except (OSError, ValueError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/settings":  # 設定画面の書き込み（profile.yaml・people.yaml の該当の行だけ。tools/settings.py）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    import settings
                    with settings.WRITE_LOCK:
                        if isinstance(req, dict) and isinstance(req.get("profile"), dict):   # プロフィールの欄
                            with _BACKUP_LOCK:
                                settings.save_profile(DATA, req["profile"])
                                build_app()
                        elif isinstance(req, dict) and isinstance(req.get("pref"), str):   # 通知と連携の欄（1つずつ）
                            if req["pref"] in settings.PREFS_THIS_PC and not self._term_ok():
                                return self._json(403, {"error": "この設定は、この PC の画面で変更してください"})
                            with _BACKUP_LOCK:   # 画面も同じ値を使う（棚卸を始めるボタンの時刻など）ので、画面用データも作り直す
                                settings.save_pref(DATA, req["pref"], req.get("value"))
                                build_app()
                        elif isinstance(req, dict) and isinstance(req.get("chat_default"), dict):
                            if req["chat_default"].get("field") == "mode" and not self._term_ok():
                                return self._json(403, {"error": "許可の既定値は、この PC の画面で変更してください"})
                            settings.save_chat_default(DATA, load_profile(), req["chat_default"])
                        elif isinstance(req, dict) and isinstance(req.get("bridge_ai"), bool):
                            settings.set_top_scalar(DATA / "profile.yaml", "bridge_ai", req["bridge_ai"], settings.BRIDGE_AI_NOTE)
                        elif isinstance(req, dict) and ("quota" in req or "quota_topup" in req):   # DayShirube AI の使える量の枠
                            import bridge_ai_quota
                            bridge_ai_quota.save(DATA, req)
                        else:
                            raise ValueError("保存する設定を指定してください")
                    return self._json(200, {"settings": settings_overview(), "data": app_payload()})
                except (OSError, ValueError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/settings/projects":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                import onboarding_edit
                import project_settings
                import settings
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    with settings.WRITE_LOCK, worklog_lock():
                        action = req.get("action") if isinstance(req, dict) else None
                        if action == "add":
                            pid = onboarding_edit.add_project(req, load_projects=load_projects, new_project=new_project)
                        elif action == "update":
                            pid = project_settings.update(PROJECTS, load_projects(), req)
                        else:
                            raise ValueError("プロジェクトの操作を指定してください")
                        refresh_outputs(project=pid)
                        docs_invalidate()
                        data = app_payload()
                    with _BACKUP_LOCK:
                        backup("画面: プロジェクトの設定")
                    return self._json(200, {"data": data})
                except (OSError, ValueError, yaml.YAMLError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/start":  # はじめに: AI なしで入力したもの（名前・勤務時間・会議・大枠・メンバー。tools/onboarding_edit.py）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    import onboarding_edit
                    kind = req.get("kind") if isinstance(req, dict) else None
                    import settings
                    if kind in ("project-preview", "project-suggest", "first-day"):
                        if not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        if kind == "first-day":
                            proposal = start_first_day(req, ics_feeds)
                            if proposal.get("saved"):
                                refresh_outputs()
                                with _BACKUP_LOCK:
                                    backup("画面: 初日の時間割を保存")
                                proposal["data"] = app_payload()
                            return self._json(200, proposal)
                        import start_insight
                        if kind == "project-preview":
                            return self._json(200, start_insight.preview(work_folder_path(str(req.get("path") or ""))))
                        return self._json(200, start_insight.suggest(ROOT, req.get("agent"), req.get("excerpt"), load_ui()["language"]))
                    if kind == "folder-files":
                        if not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        return self._json(200, {"files": start_folder_files(str(req.get("path") or ""))})
                    if kind == "pull":
                        if not self._term_ok() or not pcsync_on():
                            return self._json(403, {"error": "forbidden"})
                        result = pcsync_pull()
                        if not result.get("ok"):
                            raise ValueError("同期できませんでした。今日の画面で同期状況を確認してください。")
                        return self._json(200, {"start": start_overview(), "data": app_payload()})
                    if kind in ("autostart", "autostart-off"):
                        if not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        with settings.WRITE_LOCK:
                            if kind == "autostart":
                                onboarding_edit.enable_autostart(ROOT, APP)
                            else:
                                onboarding_edit.disable_autostart(ROOT, APP)
                        return self._json(200, {"start": start_overview(), "data": app_payload()})
                    with settings.WRITE_LOCK:
                        if kind == "basics":
                            onboarding_edit.save_basics(DATA, req)
                            start_save_state(hours_deferred=False)
                        elif kind in ("projects", "defer-projects", "defer-hours"):
                            if not self._term_ok():
                                return self._json(403, {"error": "forbidden"})
                            if kind == "projects":
                                start_projects(req)
                                docs_invalidate()
                            elif kind == "defer-hours":
                                start_save_state(hours_deferred=True)
                            else:
                                start_save_state(deferred=True)
                        elif kind == "project":
                            onboarding_edit.add_project(req, load_projects=load_projects, new_project=new_project)
                        elif kind == "person":
                            onboarding_edit.add_person(DATA, req)
                        else:
                            raise ValueError("kind は basics・project・person・autostart・autostart-off のどれかです")
                    refresh_outputs()
                    with _BACKUP_LOCK:
                        backup(f"画面: はじめに（{kind}）")
                    return self._json(200, {"start": start_overview(), "data": app_payload()})
                except (OSError, ValueError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/decide":  # 今なにする？（OpenAI の Decisions API で次のタスクを1つ選ぶ。データは書き換えない。tools/decide.py）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                import decide
                today, prof = dt.date.today(), load_profile()
                rule = lambda note=None: {**decide.rule_pick(load_projects(), today, lambda t: is_background(t, today, holidays(prof))), **({"note": note} if note else {})}
                if not bridge_ai_enabled(prof):   # DayShirube AI を使わないワークスペース（会社など）: 外部に送らずルールだけで選ぶ
                    return self._json(200, rule())
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if not isinstance(req, dict):
                        raise ValueError("依頼の形式が不正です")
                    return self._json(200, decide.next_task(ROOT, load_projects(), summary(today), request_id=req.get("request_id")))
                except (OSError, RuntimeError, ValueError) as ex:
                    return self._json(200, rule(f"DayShirube AI が使えないので、ルールで選びました（{ex}）"[:200]))
            if self.path == "/api/codex/test":
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if not isinstance(req, dict):
                        raise ValueError("設定が不正です。")
                    return self._json(200, codex_test_folder(str(req.get("project") or ""), str(req.get("folder") or "")))
                except (OSError, ValueError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/versions":  # 版の取り直し（読み取りのみ。データは書き換えない）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    try:
                        refresh_icons()  # 新しく登録した項目のアイコンも一緒に取る
                    except Exception as ex:
                        sys.stderr.write(f"icons 失敗: {ex}\n")
                    return self._json(200, {"versions": refresh_versions(), "icons": load_icons()})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/terminal":  # 右パネルのターミナル（tools/terminal.py）。この PC の画面からだけ
                if not self._term_ok():
                    return self._json(403, {"error": "ターミナルはこの PC の画面からだけ使えます"})
                import terminal
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, terminal.handle_post(req if isinstance(req, dict) else {}))
                except LookupError as ex:
                    return self._json(404, {"error": str(ex)})
                except (ValueError, TypeError, OSError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/cli-updates":
                if not self._term_ok():
                    return self._json(403, {"error": "この PC の画面から操作してください"})
                import cli_updates
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    req = req if isinstance(req, dict) else {}
                    running = [job["agent"] for job in chat_running()]
                    if req.get("all") is True:
                        result = cli_updates.start_all(GEN, running)
                        result["rows"] = {agent: {**row, "allowed": True} for agent, row in result["rows"].items()}
                        return self._json(200, result)
                    return self._json(200, {**cli_updates.start(GEN, str(req.get("agent") or ""), running), "allowed": True})
                except (ValueError, OSError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/agent-setup":
                if not self._term_ok():
                    return self._json(403, {"error": "この PC の画面から操作してください"})
                from agent_accounts import stores
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    action = req.get("action") if isinstance(req, dict) else None
                    if action == "open-login":
                        from agent_login import open_login

                        return self._json(200, open_login(str(req.get("agent") or "")))
                    verb, _, kind = str(action or "").partition("-")   # add-codex・rename-claude など
                    store = stores().get(kind)
                    if store is None or verb not in ("add", "rename", "remove"):
                        raise ValueError("接続の操作が不正です")
                    target = str(req.get("id") or "")
                    with _CHAT_LOCK:
                        if verb == "add":
                            fields = {field["key"]: req.get(field["key"]) for field in store.setup_fields}
                            return self._json(200, store.add(GEN, req.get("name"), **fields))
                        if verb == "rename":
                            return self._json(200, store.rename(GEN, target, req.get("name")))
                        if any(job["agent"] == target for job in chat_running()):
                            raise ValueError("この接続で動いている会話があります。終わってから外してください")
                        store.remove(GEN, target)
                    return self._json(200, {"ok": True})
                except (ValueError, OSError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/chat":  # 画面のチャット: Claude Code の CLI を動かす（localhost・独自ヘッダ必須）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") in ("voice-connect", "voice-disconnect"):
                        if not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        return self._json(200, chat_voice_connect(req))
                    if req.get("action") == "history-restore-skill":
                        if not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        import skill_versions
                        skill_versions.restore(ROOT, growth_folders(), str(req.get("id") or ""),
                                               version=str(req.get("version") or ""))
                        with _BACKUP_LOCK:
                            backup("スキルの改善を元に戻す")
                        return self._json(200, {"ok": True})
                    if req.get("action") in ("skill-rating", "skill-measure"):
                        if not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        import skill_effects
                        if req["action"] == "skill-rating":
                            result = skill_effects.rate(ROOT, req.get("request"), req.get("key"), req.get("rating"),
                                                        req.get("reason", ""), revision=req.get("revision", 0))
                            return self._json(200, result)
                        skill_effects.configure(ROOT, req.get("enabled"))
                        return self._json(200, {"ok": True})
                    if req.get("action") in ("history-drop", "history-replace"):
                        if not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        import ai_history
                        with worklog_lock():
                            ai_history.change(ROOT, req)
                        return self._json(200, {"ok": True})
                    if req.get("action") == "limits":  # 使用量を取り直す
                        return self._json(200, {"limits": limits_refresh(str(req.get("agent") or "claude"))})
                    if req.get("action") == "stop":
                        chat_stop(str(req.get("job") or ""))
                        return self._json(200, {"ok": True})
                    if req.get("action") == "stop-app":   # one background command; its conversation goes on
                        import chat_held
                        chat_held.stop_app(str(req.get("session") or ""), str(req.get("id") or ""))
                        return self._json(200, {"ok": True})
                    if req.get("action") == "codex-resume-command":
                        if sys.platform not in ("darwin", "win32") or not self._term_ok():
                            return self._json(403, {"error": "再開コマンドはこの PC の画面からコピーしてください"})
                        return self._json(200, {"command": chat_codex_resume_command(req.get("session"))})
                    if req.get("action") == "claude-payg-ok":   # [Send with pay as you go] (core/claude-payg-ask.js)
                        import claude_billing
                        return self._json(200, {"limits": claude_billing.accept(CLAUDE_LIMITS)})
                    if req.get("action") == "claude-login":   # is the person back from the sign-in?
                        import claude_billing
                        from secrets_vault import agent_env
                        return self._json(200, {"limits": claude_billing.check_login(CLAUDE_LIMITS, GEN, _claude_bin(), agent_env())})
                    if req.get("action") == "allow-secrets":   # [Send as is] in the check before sending (secret-scan.js)
                        import secrets_vault
                        secrets_vault.allow(str(req.get("text") or ""))
                        return self._json(200, {"ok": True})
                    if req.get("action") == "approval-command":
                        if not self._term_ok():
                            return self._json(403, {"error": "コマンド全文はこの PC の画面で確認してください"})
                        return self._json(200, chat_approve_command(str(req.get("job") or ""), str(req.get("id") or "")))
                    if req.get("action") == "approve":   # 承認カード（tools/chat_approve.py）
                        remember = req.get("remember") is True
                        if remember and not self._term_ok():
                            return self._json(403, {"error": "承認の記憶はこの PC の画面から操作してください"})
                        chat_approve_answer(str(req.get("job") or ""), str(req.get("id") or ""), req.get("allow") is True,
                                            remember=remember, via="phone" if self.headers.get("X-Bridge-Remote") else "pc" if self._term_ok() else "")
                        return self._json(200, {"ok": True})
                    if req.get("action") == "screen-phase":   # wait for the person, or start (tools/chat_screen.py)
                        if self.headers.get("X-Bridge-Remote"):
                            return self._json(403, {"error": "画面の操作は PC の画面だけで行います"})
                        import chat_screen
                        ok = chat_screen.job_phase(CHAT_JOBS.get(str(req.get("job") or "")), str(req.get("id") or ""), str(req.get("phase") or ""))
                        return self._json(200, {"ok": ok})
                    if req.get("action") == "screen-result":   # the right panel ran what the AI asked (tools/chat_screen.py)
                        if self.headers.get("X-Bridge-Remote"):
                            return self._json(403, {"error": "画面の操作は PC の画面だけで行います"})
                        done = chat_screen_result(str(req.get("job") or ""), str(req.get("id") or ""), req.get("result"))
                        return self._json(200, {"ok": done})
                    if req.get("action") == "forget-approvals":
                        if not self._term_ok():
                            return self._json(403, {"error": "承認の記憶はこの PC の画面から操作してください"})
                        import chat_outside
                        chat_approve.forget_approvals()
                        chat_outside.forget(ROOT)
                        return self._json(200, {"ok": True})
                    if req.get("action") in ("suggest", "edit-dictation", "recap"):
                        editing = req["action"] == "edit-dictation"
                        if editing and not self._term_ok():
                            return self._json(403, {"error": "Open the PC chat to edit a dictation draft"})
                        import chat_suggest, codex_accounts
                        import codex_setup
                        agent = str(req.get("agent") or "claude")
                        adapter = chat_agent_adapter(agent)
                        account = adapter if isinstance(adapter, codex_accounts.ManagedCodex) else claude_account(agent)
                        options = dict(agent=agent, bridge_ai=bridge_ai_enabled(),
                                       claude=_claude_bin_for_extras(), codex=codex_setup.find_bin(), account=account)
                        if editing:
                            return self._json(200, chat_suggest.edit_dictation(ROOT, str(req.get("text") or ""), **options))
                        if req["action"] == "recap":
                            return self._json(200, chat_suggest.recap(ROOT, req.get("turns"), live=req.get("live") is True,
                                                                      language=str(req.get("language") or "ja"), **options))
                        return self._json(200, chat_suggest.suggest(ROOT, str(req.get("user") or ""),
                                                                   str(req.get("reply") or ""), **options))
                    if req.get("action") == "suggest-title":
                        return self._json(200, {"title": chat_suggest_title(req.get("session"))})
                    if req.get("action") == "rename":
                        return self._json(200, {"sessions": chat_rename(req.get("session"), str(req.get("title") or ""))})
                    if req.get("action") in ("bot-request", "retry-bot-request", "cancel-bot-request"):
                        return self._json(200, chat_bot_request(req))
                    if req.get("action") == "delegate":
                        return self._json(200, delegate_requests(req, local_controls=self._term_ok()))
                    jid = chat_start_request(req, local_controls=self._term_ok())
                    if self.headers.get("X-Bridge-Remote") and jid in CHAT_JOBS:
                        CHAT_JOBS[jid]["from_phone"] = True   # report back even while the PC is in use (tools/phone_waiting.py)
                    return self._json(200, {"job": jid})
                except Exception as ex:
                    from claude_billing import NeedsConsent
                    return self._json(400, {"error": str(ex), **({"code": ex.code} if isinstance(ex, NeedsConsent) else {})})
            if self.path.startswith("/api/chat-file"):  # チャット・AI bot へのファイルの添付（本文はファイルそのもの。tools/chat_files.py）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import chat_files
                    from urllib.parse import parse_qs, urlparse
                    n = int(self.headers.get("Content-Length") or 0)
                    if n > chat_files.MAX_BYTES:
                        raise ValueError(f"大きすぎます（{chat_files.MAX_BYTES // 1024 // 1024}MB まで）")
                    name = (parse_qs(urlparse(self.path).query).get("name") or [""])[0]
                    return self._json(200, chat_files.save(CHAT_LOGS / "files", name, self.rfile.read(n)))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/memo":  # メモ帳の保存・削除（data/memos/）。編集モードがオフでも書ける
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    req.pop("_extra", None)
                    req.pop("_request", None)
                    if req.get("action") == "image":   # 画像の貼り付け。メモを保存したときに一緒にバックアップされる
                        return self._json(200, memo_image_save(str(req.get("data") or "")))
                    res = import_recap(str(req.get("text") or ""), req.get("context")) if req.get("action") == "import" else memo_action(req)
                    if not req.get("quiet"):   # 自動保存は Git にコミットしない（Ctrl+S やほかの保存のついでに入る）
                        with _BACKUP_LOCK:
                            backup(f"メモ: {res.get('id') or res.get('deleted')} を{ {'delete': '削除', 'import': '取り込み', 'move': '移動', 'template': '保存', 'comment': 'コメント'}.get(req.get('action'), '保存') }")
                    if "meta" in res:
                        res["meta"] = memo_visible_meta(res["meta"])
                    return self._json(200, {"memo": res, "memos": list_memos()})
                except Exception as ex:
                    import request_ids
                    return self._json(409 if isinstance(ex, request_ids.RequestConflict) else 400, {"error": str(ex)})
            if self.path == "/api/minutes/trash":
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if not isinstance(req, dict) or not isinstance(req.get("path"), str):
                        raise ValueError("議事録のパスが不正です")
                    with _BACKUP_LOCK:
                        trash_minutes(req["path"])
                        docs_invalidate()
                        build_app()
                    return self._json(200, {"ok": True})
                except (OSError, ValueError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/voice/speech":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                import qwen_speech
                return qwen_speech.handle(self)
            if self.path.startswith("/api/voice"):  # 音声入力の文字起こし（tools/voice.py。Whisper を PC の中で）。編集モードがオフでも使える
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import voice
                    from urllib.parse import parse_qs, urlparse
                    u = urlparse(self.path)
                    n = int(self.headers.get("Content-Length") or 0)
                    if u.path == "/api/voice/transcribe":   # 本文は WAV（JSON ではない）
                        if not 0 < n <= voice.WAV_MAX:
                            raise ValueError("音声が空か、長すぎます")
                        q = parse_qs(u.query)
                        if q.get("preview") == ["1"]:
                            return self._json(200, voice.preview(self.rfile.read(n), (q.get("lang") or ["ja"])[0]))
                        project_id = (q.get("project") or [""])[0][:100]
                        return self._json(200, voice.transcribe(
                            self.rfile.read(n), (q.get("lang") or ["ja"])[0], voice_words(project_id),
                            (q.get("prev") or [""])[0][:200], conversation=q.get("conversation") == ["1"]))
                    if u.path.startswith("/api/voice/speakers"):   # who speaks when in a recording (tools/speakers.py)
                        import speakers
                        if u.path == "/api/voice/speakers":
                            return self._json(200, speakers.handle(json.loads(self.rfile.read(n) or b"{}")))
                        if u.path != "/api/voice/speakers/sound" or not 0 < n <= speakers.PART_MAX:
                            raise ValueError("音声が空か、長すぎます")
                        return self._json(200, speakers.add((parse_qs(u.query).get("job") or [""])[0], self.rfile.read(n)))
                    if u.path == "/api/voice/file":   # a file brought along instead of the download (tools/voice_setup.py)
                        self.close_connection = True   # a refused file leaves its body unread
                        if sys.platform == "win32" and not self._term_ok():
                            return self._json(403, {"error": "forbidden"})
                        return self._json(200, voice.add_file(self.rfile.read, n))
                    if u.path != "/api/voice":
                        return self._json(404, {"error": "not found"})
                    req = json.loads(self.rfile.read(n) or b"{}")
                    if req.get("action") == "warmup":
                        return self._json(200, {"warmed": voice.warmup() is not None})
                    if req.get("action") == "prepare" and sys.platform == "win32" and not self._term_ok():
                        return self._json(403, {"error": "forbidden"})
                    return self._json(200, voice.prepare() if req.get("action") == "prepare" else voice.status())
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path.startswith("/api/recording"):  # 会議の録音・録画（22_recordings.py）。編集モードがオフでも使える
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    from urllib.parse import parse_qs, urlparse
                    u = urlparse(self.path)
                    n = int(self.headers.get("Content-Length") or 0)
                    if u.path == "/api/recording/chunk":   # 本文は WebM のかけら（JSON ではない）
                        if n > REC_CHUNK_MAX:
                            raise ValueError("大きすぎます")
                        q = parse_qs(u.query)
                        return self._json(200, rec_chunk((q.get("id") or [""])[0], int((q.get("seq") or ["-1"])[0]), self.rfile.read(n)))
                    if u.path != "/api/recording":
                        return self._json(404, {"error": "not found"})
                    req = json.loads(self.rfile.read(n) or b"{}")
                    act = req.get("action")
                    if act == "start":
                        return self._json(200, rec_start(req))
                    if act == "stop":
                        return self._json(200, rec_stop(str(req.get("id") or ""), req.get("duration_ms")))
                    if act == "delete":
                        return self._json(200, rec_delete(str(req.get("id") or "")))
                    if act == "link":
                        return self._json(200, rec_link(str(req.get("id") or ""), req.get("memo"), req.get("context")))
                    raise ValueError("action が不明です")
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/secrets":  # 秘密の保管庫（data/secrets.private.yaml）: 追加・値の取り出し・削除。画面からだけ
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    import secret_env, secrets_vault
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    try:
                        res = secrets_vault.action(DATA, req, MEMO_DIR, env_roots=[f["path"] for f in work_folders() if f.get("path")])
                    except secret_env.Exists as ex:   # the screen asks, then calls again with env.replace
                        return self._json(409, {"error": str(ex), "exists": True})
                    except secrets_vault.Locked as ex:   # 画面はパスワードを聞いて、もう一度呼ぶ
                        return self._json(423, {"error": str(ex), "locked": True})
                    if req.get("action") in ("get", "unlock", "lock", "lock-set", "lock-off"):
                        return self._json(200, res)
                    if res.get("renamed_in"):  # 名前を変えたら、参照を書き換えたメモをバックアップ（保管庫は Git に入らない）
                        with _BACKUP_LOCK:
                            backup(f"秘密の名前を変更: {req.get('rename')} → {res['name']}")
                    return self._json(200, {**res, "secrets": secrets_vault.listing(DATA, MEMO_DIR)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if pack_hook("post", self.path):  # 入っているパックの API（packs/<id>/server.py）。編集モードと同じ約束
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    with _BACKUP_LOCK:
                        res = pack_hook("post", self.path)(req)
                    return self._json(200, res)
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/ui":  # ワークスペースの表示設定。編集モードがオフでも書ける
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    with _BACKUP_LOCK:
                        res = save_ui(req)
                        build_app()
                        backup("画面: 表示設定を更新")
                    return self._json(200, res)
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/theme":  # 着せ替えを編集する（tools/theme_editor.py）。{action: preview|load|save|detach}
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    import theme_editor
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    act = req.get("action")
                    if act == "preview":
                        return self._json(200, theme_editor.preview(req.get("theme")))
                    if act == "load":
                        return self._json(200, theme_editor.load(ROOT, str(req.get("id") or "")))
                    with _BACKUP_LOCK:
                        if act == "save":
                            res = theme_editor.save(ROOT, req)
                            backup_note = f"画面: 着せ替え {res['id']} を保存"
                        elif act == "detach":
                            import pack_fork
                            import packs
                            pid = str(req.get("id") or "")
                            pack_fork.detach(ROOT, pid)
                            res = {"id": pid, "packs": packs.list_packs(ROOT, with_welcome=True)}
                            backup_note = f"画面: 着せ替え {pid} を元から切り離した"
                        else:
                            raise ValueError("action は preview・load・save・detach")
                        build_app()
                        backup(backup_note)
                    return self._json(200, {**res, "ui": load_ui()})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/pack-sharing":   # 自分のパックの派生の公開範囲（tools/pack_lineage.py）
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import pack_lineage
                    import packs
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    with _BACKUP_LOCK:
                        pid = str(req.get("id") or "")
                        pack_lineage.set_sharing(ROOT, pid, str(req.get("sharing") or ""))
                        build_app()
                        backup(f"画面: パックの公開範囲 {pid}")
                    return self._json(200, {"packs": packs.list_packs(ROOT, with_welcome=True)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/pack-community":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import pack_community
                    length = int(self.headers.get("Content-Length") or 0)
                    if not 0 < length <= 65536:
                        raise ValueError("入力内容を確認してください")
                    req = json.loads(self.rfile.read(length))
                    if req["action"] == "pick":
                        import folder_pick
                        return self._json(200, {"path": folder_pick.pick("", "参加者と共有するフォルダを選んでください")})
                    with _BACKUP_LOCK:
                        res = pack_community.handle(ROOT, req)
                        if req["action"] in ("apply", "undo"):
                            import packs
                            build_app()
                            res["packs"] = packs.list_packs(ROOT, with_welcome=True)
                        if req["action"] in ("apply", "undo") or (res.get("created") and res.get("room") == "local"):
                            backup("画面: パックの相談と工夫")
                    return self._json(200, res)
                except (KeyError, TypeError, AttributeError, StopIteration, RecursionError):
                    return self._json(400, {"error": "相談を開き直してください"})
                except (OSError, ValueError, yaml.YAMLError) as ex:
                    return self._json(400, {"error": str(ex) or "操作を確認してください"})
            if self.path == "/api/pack-customize":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import pack_customize
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") == "load":
                        return self._json(200, pack_customize.editor(ROOT, str(req.get("id") or ""), derive=req.get("derive") is True))
                    if req.get("action") != "save":
                        raise ValueError("値の派生の操作を指定してください")
                    with _BACKUP_LOCK:
                        pid = pack_customize.save(ROOT, req)
                        build_app()
                        backup(f"画面: 値の派生 {pid}")
                    return self._json(200, {"id": pid})
                except (OSError, TypeError, ValueError, yaml.YAMLError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/pack-code-fork":
                if not self._term_ok():   # PC の同じ画面から操作する
                    return self._json(403, {"error": "forbidden"})
                try:
                    import pack_code_fork
                    import pack_code_merge
                    import pack_remix
                    import packs
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    act, pid = req.get("action"), str(req.get("id") or "")
                    choices = req.get("choices")
                    source = str(req.get("source") or "")
                    if act == "preview":
                        try:
                            review = pack_remix.merge_any(ROOT, pid, source=source, choices=choices)
                        except pack_code_merge.ChoiceError as ex:
                            return self._json(200, {"choice_error": str(ex)})
                        return self._json(200, review)
                    made = {}
                    with _BACKUP_LOCK:
                        if act == "remix":
                            made = {"remix": pack_remix.create(ROOT, str(req.get("parent") or ""), str(req.get("name") or ""),
                                                               records=req.get("records") is not False)}
                            pid = made["remix"]["id"]
                        elif act == "create":
                            pack_code_fork.create(ROOT, str(req.get("parent") or ""), pid, str(req.get("name") or ""))
                        elif act == "apply":
                            token = req.get("token")
                            if not isinstance(token, str) or not token:
                                raise ValueError("元の更新内容を先に確認してください")
                            result = pack_remix.merge_any(ROOT, pid, apply=True, expected=token, source=source, choices=choices)
                            if not result["applied"]:
                                return self._json(409, {"error": result["error"] or "取り込める更新がありません"})
                        elif act == "undo":
                            pack_remix.undo_any(ROOT, pid)
                        else:
                            raise ValueError("action が不明です")
                        build_app()
                        backup(f"画面: パックの派生 {pid} ({act})")
                    return self._json(200, {**made, "packs": packs.list_packs(ROOT, with_welcome=True)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/pack-catalog":  # 置き場: 写す（add）・更新の中身を見る（check）・更新する（update）・置き場の一覧を変える（catalogs）
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    import pack_catalog
                    import packs
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    act, pid = req.get("action"), str(req.get("id") or "")
                    if act == "check":
                        return self._json(200, {"change": pack_catalog.check_update(ROOT, pid)})
                    if act == "publish-preview":
                        import pack_publish
                        with packs.state_lock(ROOT):
                            candidate = pack_publish.preview(ROOT, pid)
                        return self._json(200, {k: candidate[k] for k in ("id", "sha256", "files", "excluded")}
                                          | {"version": candidate["pack"]["version"], "path": str(candidate["path"])})
                    if act in ("propose-check", "propose"):   # みんなに公開を申請（tools/pack_propose.py。公式の置き場への PR）
                        import pack_propose
                        if act == "propose-check":
                            with packs.state_lock(ROOT):
                                return self._json(200, pack_propose.check(ROOT, pid))
                        return self._json(200, {"proposal": pack_propose.propose(ROOT, pid, str(req.get("candidate") or ""))})
                    with _BACKUP_LOCK:
                        if act == "add":
                            res = {"pack": pack_catalog.add_from_catalog(ROOT, pid, str(req.get("catalog") or ""))}
                        elif act == "update":
                            token = req.get("token")
                            if not isinstance(token, str) or not token:
                                raise ValueError("取り込む更新を先に確認してください")
                            res = {"change": pack_catalog.apply_update(ROOT, pid, expected=token)}
                        elif act == "catalogs":
                            urls = [str(x) for x in req.get("urls") or []]
                            res = {"urls": pack_catalog.set_screen_catalogs(ROOT, [f["path"] for f in work_folders()], urls)}
                        else:
                            raise ValueError("action が不明です")
                        build_app()
                        backup(f"パックの置き場: {act} {pid}".strip())
                    return self._json(200, res | {"packs": packs.list_packs(ROOT, with_welcome=True)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/security-github":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import github_watch
                    size = int(self.headers.get("Content-Length") or 0)
                    req = json.loads(self.rfile.read(size)) if 0 < size <= 2048 else None
                    return self._json(200, github_watch.handle(ROOT, req))
                except (ValueError, OSError, TypeError, KeyError, RecursionError):
                    return self._json(400, {"error": "github_watch_unavailable"})
            if self.path == "/api/pack-github":  # GitHub pulse reads GitHub with the person's token; the pack never sees it (tools/pack_github_token.py)
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import pack_github_token
                    size = int(self.headers.get("Content-Length") or 0)
                    req = json.loads(self.rfile.read(size)) if 0 < size <= 4096 else None
                    return self._json(200, pack_github_token.handle(ROOT, req))
                except pack_github_token.Refused as ex:
                    return self._json(400, {"error": str(ex)})
                except Exception as ex:   # the vault is locked, GitHub cannot be reached, and so on
                    return self._json(400, {"error": str(ex) or "GitHub から読めませんでした"})
            if self.path == "/api/push/schedule":  # PC の画面のパックから、スマホへの知らせを予約する（窓口 notify.at。js/features/pack-notify.js・tools/webpush.py）
                if not self._local_ok() or self.headers.get("X-Bridge-Remote"):   # 外からは入口（tools/remote.py）が受ける
                    return self._json(403, {"error": "forbidden"})
                try:
                    import webpush
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if not isinstance(req, dict) or not set(req) <= {"tag", "at", "title", "body"} or not isinstance(req.get("tag"), str):
                        raise ValueError("使えない問い合わせです")
                    if not webpush.schedule(ROOT, req["tag"], req.get("at"), req.get("title", ""), req.get("body", "")):
                        raise ValueError("予約できない時刻です")
                    return self._json(200, {"ok": True})
                except ValueError as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path in ("/api/pack-store", "/api/mobile-pack-store"):  # 隔離枠の保存。スマホは枠の画面があるパックだけ
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    import packs
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    pid, action = str(req.get("id") or ""), req.get("action")
                    if self.path == "/api/mobile-pack-store" and not packs.mobile_screen_pack(ROOT, pid):
                        return self._json(403, {"error": "スマホで開けるパックではありません"})
                    if action == "list":
                        return self._json(200, {"records": packs.store_records(ROOT, pid, req.get("group"))})
                    if action not in ("get", "set"):
                        raise ValueError("保存の操作を確認してください")
                    write = action == "set"
                    slot = {"group": req.get("group"), "key": req.get("key")}
                    with _BACKUP_LOCK:
                        if write and "expected" in req and packs.store(ROOT, pid, **slot) != req["expected"]:
                            return self._json(409, {"error": "別の画面で更新されています。開き直してから保存してください"})
                        if write and pid == "bookkeeping":
                            slot.update(reviewed=req.get("reviewed") is True)
                            if slot["group"] == "journal":
                                slot.update(screen_expected=req.get("expected", ...))
                        value = packs.store(ROOT, pid, req.get("value"), write=write, **slot)
                        if write:
                            backup(f"パック {req.get('id')} の保存")
                    return self._json(200, {"value": value})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/packs":  # パックを入れる・外す（tools/packs.py）。{id, enabled}
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    import packs
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") == "welcome-ready":
                        with _BACKUP_LOCK:
                            packs.confirm_welcome(ROOT, req.get("id"), req.get("installation"))
                            build_app()
                            backup("画面: パックの準備完了")
                        return self._json(200, {"packs": packs.list_packs(ROOT, with_welcome=True)})
                    if req.get("action") == "flag":   # report a pack: the filled GitHub issue form (tools/pack_flag.py)
                        import pack_flag
                        item = pack_flag.info(ROOT, str(req.get("id") or ""))
                        return self._json(200, {"item": item, "kinds": list(pack_flag.KINDS), "max": pack_flag.MAX_DETAILS})
                    if req.get("action") == "revoke-keep":   # keep a pack whose catalog only warns (tools/pack_revoke.py)
                        import pack_revoke
                        with _BACKUP_LOCK:
                            pack_revoke.keep(ROOT, str(req.get("id") or ""))
                            build_app()
                            backup("画面: 取り下げの知らせを確かめてパックを使い続ける")
                        return self._json(200, {"packs": packs.list_packs(ROOT)})
                    if req.get("action") == "ai-review":   # full AI instructions and the lines worth a look, before enabling (docs/pack-safety.md)
                        return self._json(200, packs.ai_review(ROOT, str(req.get("id") or "")))
                    if req.get("action") == "switch-standard":   # personal copy -> standard pack (tools/pack_switch.py)
                        import pack_switch
                        pid = str(req.get("id") or "")
                        with _BACKUP_LOCK:
                            res = pack_switch.switch(ROOT, pid)
                            build_app()
                            backup(f"画面: パック {pid} を標準版に切り替えた")
                        return self._json(200, res | {"pack_shelf": packs.shelved(ROOT)})
                    if req.get("action") in ("uninstall", "restore"):   # マイパックから除く／アンインストールした自作のパックを戻す
                        pid = str(req.get("id") or "")
                        with _BACKUP_LOCK:
                            res = packs.uninstall(ROOT, pid) if req["action"] == "uninstall" else packs.restore(ROOT, pid, confirm=req.get("confirm") is True)
                            build_app()
                            backup(f"画面: パック {pid} を" + ("アンインストールした" if req["action"] == "uninstall" else "戻した"))
                        stop_inactive_pack_work(res["packs"])
                        return self._json(200, res | {"pack_shelf": packs.shelved(ROOT)})
                    if req.get("action") == "pause":   # 持ったまま止める／再開する（標準パック・パックに含まれる機能も）
                        pid = str(req.get("id") or "")
                        with _BACKUP_LOCK:
                            res = packs.set_paused(ROOT, pid, req.get("paused") is True)
                            build_app()
                            backup(f"画面: パック {pid} を" + ("止めた" if req.get("paused") is True else "再開した"))
                        stop_inactive_pack_work(res["packs"])
                        return self._json(200, res)
                    if not isinstance(req.get("enabled"), bool):
                        raise ValueError("enabled は true か false")
                    if req.get("kind") == "extension":   # 自分の拡張（extensions/<id>/extension.yaml の enabled）
                        import extensions
                        with _BACKUP_LOCK:
                            extensions.set_enabled(ROOT, str(req.get("id") or ""), req["enabled"])
                            build_app()
                            backup("画面: 拡張を" + ("入れた" if req["enabled"] else "外した"))
                        return self._json(200, {"packs": packs.list_packs(ROOT, with_welcome=True), "pack_extensions": packs.extension_items(ROOT)})
                    with _BACKUP_LOCK:
                        res = packs.set_enabled(ROOT, str(req.get("id") or ""), req["enabled"], confirm=req.get("confirm") is True)   # 本体の外のパックは画面の確認が要る
                        build_app()
                        backup("画面: パックを" + ("入れた" if req["enabled"] else "外した"))
                    stop_inactive_pack_work(res["packs"])
                    return self._json(200, res)
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/pack-bundle":  # パックをファイル1つ（ZIP）で書き出す・取り込む（tools/pack_bundle.py）。{action, id | data(base64)}
                if not self._local_ok() or self.headers.get("X-Bridge-Remote"):
                    return self._json(403, {"error": "forbidden"})
                try:
                    import base64
                    import pack_bundle
                    import packs
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") == "export":
                        name, data = pack_bundle.export(ROOT, str(req.get("id") or ""))
                        return self._json(200, {"name": name, "data": base64.b64encode(data).decode("ascii")})
                    if req.get("action") != "import":
                        raise ValueError("action が不明です")
                    data = base64.b64decode(str(req.get("data") or ""), validate=True)
                    with _BACKUP_LOCK:
                        p = pack_bundle.import_bytes(ROOT, data)
                        build_app()
                        backup(f"画面: パック {p['id']} をファイルから追加")
                    return self._json(200, {"id": p["id"], "packs": packs.list_packs(ROOT, with_welcome=True)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/harness":  # ハーネス: 元（rules/harness.yaml ＋ data/harness.yaml）から各 AI へ配り直す（tools/harness.py）
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    import harness
                    return self._json(200, {"done": harness.build(ROOT), "status": harness.status(ROOT)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/skill-grow":
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    result = skill_grow.action(ROOT, growth_folders(), req)
                    if req["action"] in {"health", "conversation", "trial", "optimize"}:
                        return self._json(200, result)
                    if req["action"] != "grow" and not result.get("duplicate"):
                        with _BACKUP_LOCK:
                            backup(f"スキルの改善: {req['action']}")
                    return self._json(200, {**result, "skills": skill_grow.overview(ROOT, growth_folders()), "auto": skill_grow.auto_history(ROOT)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/skills":  # 外のスキル: 入れる・取り直す・移す・外す（tools/skill_import.py）
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    from skill_grow import change_lock
                    import skill_import
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    fs, act, name = [str(f["path"]) for f in work_folders()], req.get("action"), str(req.get("name") or "")
                    with change_lock(ROOT):
                        if act == "add":
                            done = skill_import.screen_add(ROOT, fs, str(req.get("src") or ""),
                                                           str(req.get("to") or "user"), [str(x) for x in req.get("paths") or []])
                        elif act == "update":
                            done = skill_import.update(ROOT, name, fs)
                        elif act == "move":
                            to = skill_import.screen_destination(ROOT, fs, str(req.get("to") or ""))
                            done = skill_import.move(ROOT, name, to, fs)
                        elif act == "remove":
                            done = skill_import.remove(ROOT, name, fs)
                        else:
                            raise ValueError("action が不明です")
                    if any(x.startswith("✓") or "外しました" in x or "移しました" in x for x in done):
                        backup(f"スキル: {act} {name or req.get('src') or ''}".strip())
                    return self._json(200, {"done": done, "installed": skill_import.installed(ROOT, fs)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/slack":  # 設定の「連携」の Slack: つなぐ・外す・試しに送る
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, slack_api(req))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/network":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    with _BACKUP_LOCK:   # the screen reads the switch from its data (browser speech recognition)
                        saved = network_save(req)
                        build_app()
                    return self._json(200, saved)
                except (OSError, ValueError) as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/routines":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, routines_action(req))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/loose-ends":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, loose_ends_action(req))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/spare":
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, spare_action(req))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/bots":  # AI の bot: 今すぐ動かす・オンオフ・案の承認／見送り・話す
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") == "approve-always" and not self._term_ok():   # like "remember" on the cards of a chat
                        return self._json(403, {"error": "「次回も許可」は、この PC の画面から操作してください"})
                    return self._json(200, bots_action(req))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path in ("/api/notify-history", "/api/chat-waiting"):
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    size = int(self.headers.get("Content-Length") or 0)
                    if not 0 < size <= 128 * 1024:
                        raise ValueError("通知の指定が不正です")
                    req = json.loads(self.rfile.read(size))
                    if not isinstance(req, dict):
                        raise ValueError("通知の指定が不正です")
                    if self.path == "/api/chat-waiting":
                        return self._json(200, phone_waiting_status(req))
                    return self._json(200, notify_history_status(req))
                except ValueError as ex:
                    return self._json(400, {"error": str(ex)})
                except Exception:
                    return self._json(500, {"error": "通知履歴を更新できませんでした"})
            if self.path == "/api/notify/presence":   # this PC's screen is in front or not (tools/notify_presence.py)
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                import notify_presence
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                return self._json(200, notify_presence.report(bool(req.get("active")), bool(req.get("used"))))
            if self.path == "/api/attention":   # seconds the person spends in each chat; off unless turned on (tools/attention.py)
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                import attention
                try:
                    size = int(self.headers.get("Content-Length") or 0)
                    req = json.loads(self.rfile.read(size)) if 0 < size <= 4096 else None
                    if not isinstance(req, dict):
                        raise ValueError("Invalid measurement")
                    return self._json(200, attention.report(ROOT, req))
                except ValueError as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/notify/test":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    return self._json(200, notify_test())
                except Exception:
                    return self._json(500, {"error": "テスト通知を送信できませんでした"})
            if self.path == "/api/notify":  # 計画の通知（OS の通知）: 今日は止める・再開
                if not self._local_ok() or self.headers.get("X-Focus") != "1":
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, notify_mute(bool(req.get("mute"))))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/deps":  # 画面のライブラリを上げる（同じ大きな版の中で・取り下げと出たばかりの版は使わない）
                if not self._local_ok() or not (APP / ".git").exists():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import deps
                    done = deps.update()
                    return self._json(200, {"done": done, "status": deps_status(force=True)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/apps":  # PC に入っているアプリを取り直す・確認済みにする（データは .bridge/）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import installed_apps
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    f = installed_apps.inventory_path(GEN)
                    with _APPS_LOCK:
                        if req.get("action") == "refresh":
                            return self._json(200, installed_apps.refresh(f))
                        if req.get("action") == "ack":
                            return self._json(200, installed_apps.ack(f, req.get("key") or None))
                    raise ValueError("action が不明です")
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/restart":  # 画面の「サーバーを再起動」: 自動再起動が効かず古いコードのままのとき（tools/autoreload.py）
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                import autoreload
                with _CHAT_LOCK:
                    started = autoreload.state()["started"]
                    if autoreload.RESTARTING.is_set():
                        return self._json(200, {"ok": True, "started": started})
                    if sys.platform == "darwin":
                        if busy() or (updater and updater.status()["phase"] == "installing"):
                            return self._json(409, {"error": "進行中の処理が終わってから、サーバーを再起動してください"})
                        import autostart_mac
                        if not autostart_mac.managed(port):
                            try:
                                autostart_mac.start_session(ROOT, port, previous_pid=os.getpid())
                            except (ValueError, OSError, subprocess.TimeoutExpired) as ex:
                                sys.stderr.write(f"Mac の再起動を予約できませんでした: {ex}\n")
                                return self._json(503, {"error": "Mac のログインセッションで再起動できません。DayShirube を終了し、ログイン中の Mac から開き直してください"})
                    autoreload.restart(fresh_process=sys.platform == "darwin")
                return self._json(200, {"ok": True, "started": started})
            if self.path == "/api/reload-now":  # 画面の「今すぐ切り替える」: 進行中のチャットを待たずに新しいコードで起動し直す（tools/autoreload.py）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                import autoreload
                if not autoreload.state()["waiting"]:
                    return self._json(409, {"error": "切り替えを待っている更新はありません"})
                autoreload.force()
                return self._json(200, {"ok": True})
            if self.path == "/api/app-update":
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                if not updater:
                    return self._json(409, {"error": "App update is unavailable"})
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                    if not 0 < length <= 1024:
                        raise ValueError("Invalid app update request")
                    req = json.loads(self.rfile.read(length))
                    if isinstance(req, dict) and req.get("action") == "check":
                        return self._json(200, updater.check())
                    if isinstance(req, dict) and req.get("action") == "install" and isinstance(req.get("version"), str):
                        return self._json(200, updater.apply(req["version"]))
                    if isinstance(req, dict) and req.get("action") == "restore" and isinstance(req.get("version"), str):
                        return self._json(200, updater.restore(req["version"]))
                    raise ValueError("Invalid app update request")
                except ValueError as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/open-file":  # a file in the chat: open in its app, show in the file manager, or copy the file (tools/open_file.py)
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import open_file
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    raw = str(Path(str(req.get("path") or "")).expanduser())
                    if (how := req.get("how")) in ("reveal", "copy"):
                        f = chat_media.workspace_preview_path(raw, GEN, chat_media.PREVIEW_SUFFIXES | set(chat_media.VIDEO_MIME)) or doc_safe_any(raw)
                        return self._json(200, {"name": open_file.reveal(f) if how == "reveal" else open_file.copy_file(f)})
                    f = doc_safe_path(raw, open_file.OPEN_EXT)
                    return self._json(200, {"opened": open_file.open_with_app(f)})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/pc":  # PC の状態: 電源設定などの操作
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    import pc_health
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    return self._json(200, pc_health.action(req))
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/md":  # 資料の Mermaid の図を書き換える（資料ビューアの「図を編集」）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    action = req.get("action")
                    path = str(req.get("path") or "")
                    if Path(path).resolve().name.casefold() == "skill.md" and not self._term_ok():
                        return self._json(403, {"error": "forbidden"})
                    if action == "save":
                        result = doc_save_text(path, str(req.get("old") or ""), str(req.get("new") or ""))
                    elif action == "pdf":
                        result = doc_save_pdf(path, str(req.get("html") or ""), bool(req.get("overwrite")))
                    elif action == "word":
                        result = doc_save_word(path, str(req.get("data") or ""), bool(req.get("overwrite")))
                    elif action == "snap":   # Word に貼る画像（埋め込みの draw.io・HTML）。ファイルは書かない
                        return self._json(200, doc_snap(path, str(req.get("kind") or ""), int(req.get("width") or 690), int(req.get("height") or 0)))
                    elif action == "drawio":
                        result = doc_save_drawio(path, str(req.get("rev") or ""), str(req.get("xml") or ""), str(req.get("svg") or ""))
                    elif action == "mermaid":
                        result = doc_save_mermaid(path, int(req.get("index")), str(req.get("old") or ""), str(req.get("new") or ""))
                    else:
                        raise ValueError("action が不明です")
                    docs_invalidate()
                    return self._json(200, result)
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/folders":  # 資料庫・作業フォルダの登録・外す（資料の画面から）
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") in ("pick", "places"):   # パスを手で入れずに選ぶ（tools/folder_pick.py）。登録はしない
                        import folder_pick
                        if self.headers.get("X-Bridge-Remote"):   # PC の前にいる人だけ（スマホから PC に選ぶ画面を出さない）
                            return self._json(403, {"error": "この PC の画面からだけ使えます"})
                        if req["action"] == "places":
                            return self._json(200, {"places": folder_pick.places()})
                        prompt = {"work": "作業フォルダにするフォルダを選んでください", "chat": "会話を始めるフォルダを選んでください"}.get(
                            str(req.get("kind") or ""), "資料庫にするフォルダを選んでください")
                        return self._json(200, {"path": folder_pick.pick(str(req.get("start") or ""), prompt)})
                    if req.get("action") == "add_doc":
                        res = doc_folder_add(str(req.get("path") or ""), str(req.get("name") or ""))
                        msg = f"画面: 資料庫 {res['name']} を登録"
                    elif req.get("action") == "add_work":   # 作業フォルダ（大枠と結ぶ）。入口のファイルは無いものだけ作る
                        res = work_folder_add(str(req.get("path") or ""), str(req.get("project") or ""), str(req.get("name") or ""),
                                              scaffold=req.get("scaffold") is not False)
                        msg = f"画面: 作業フォルダ {res['name']} を登録"
                    elif req.get("action") == "remove":   # 資料庫・作業フォルダの登録を外す（中身は消さない）
                        res = folder_remove(str(req.get("path") or ""))
                        msg = f"画面: フォルダ {res['name']} の登録を外す"
                    else:
                        raise ValueError("action が不明です")
                    refresh_outputs()
                    with _BACKUP_LOCK:
                        backup(msg)
                    docs_invalidate()
                    catalog = docs_catalog() if req.get("catalog") else docs_api(fresh=True)
                    return self._json(200, {"result": res, **catalog, "data": app_payload()})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/launcher":  # 自分用の項目の追加・編集・削除（画面の編集モード）。Git には入らない
                if not self._local_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") == "try":
                        return self._json(200, {"launcher": launcher_private_action(req)})
                    with _BACKUP_LOCK:
                        result = launcher_private_action(req)
                    return self._json(200, {"launcher": result})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path == "/api/work-job":   # hand over, stop, use the result (tools/work_job_desk.py); never pressed by an AI
                if not self._term_ok() or self.headers.get("X-Screen-AI"):
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    res = work_job_act(req)
                    if req.get("action") in ("apply", "take_back"):   # documents and the log of the task changed
                        refresh_outputs()
                        with _BACKUP_LOCK:
                            backup("Work handed over: " + req["action"])
                        res["data"] = app_payload()
                    return self._json(200, res)
                except (ValueError, RuntimeError) as ex:
                    return self._json(400, {"error": str(ex)})
                except OSError:
                    return self._json(400, {"error": "ファイルを読み書きできませんでした。もう一度試してください。"})
            if self.path == "/api/task-sync":   # share, receive, choose, stop: sends tasks to the cloud, so only the person's own press
                if not self._term_ok() or self.headers.get("X-Screen-AI"):
                    return self._json(403, {"error": "forbidden"})
                try:
                    res = task_sync_act(json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}"))
                    return self._json(400 if "error" in res else 200, res)
                except (ValueError, OSError):
                    return self._json(400, {"error": "ファイルを読み書きできませんでした。もう一度試してください。"})
            if self.path in ("/api/meeting-prep", "/api/work-ahead"):
                if not self._term_ok() or self.headers.get("X-Screen-AI"):
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    work = self.path == "/api/work-ahead"
                    with worklog_lock():
                        result = work_ahead_editor(req) if work else meeting_editor(req)
                    if not work and req.get("action") not in ("read", "schedule", "cancel_schedule"):
                        with _BACKUP_LOCK:
                            backup("Meeting preparation")
                    return self._json(200, result)
                except ValueError as ex:
                    return self._json(400, {"error": str(ex)})
                except Exception:
                    message = ("予定か記録が変わりました。読み直してください。" if self.path == "/api/work-ahead"
                               else "会議の準備を読み書きできませんでした。")
                    return self._json(400, {"error": message})
            if self.path == "/api/work":   # take back a change from the history, or make it again (parts/41_operations.py)
                if not self._term_ok():
                    return self._json(403, {"error": "forbidden"})
                try:
                    req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                    if req.get("action") not in ("undo", "redo"):
                        raise ValueError("action が不明です")
                    with worklog_lock():
                        res = operation_switch(str(req.get("id") or ""), undone=req["action"] == "undo")
                    refresh_outputs()
                    with _BACKUP_LOCK:
                        backup("画面: 操作履歴から" + ("元に戻す" if res["undone"] else "やり直す"))
                    return self._json(200, {"result": res, "data": app_payload()})
                except Exception as ex:
                    return self._json(400, {"error": str(ex)})
            if self.path not in ("/api/status", "/api/daily", "/api/task"):
                return self._json(404, {"error": "not found"})
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                if req.get("undo"):
                    with worklog_lock():
                        res = operation_undo_token(req["undo"], req.get("fallback"))
                    msg = "画面: 直前の変更を元に戻す"
                elif self.path == "/api/daily" and req.get("action") == "midday_preview":
                    return self._json(200, {"result": midday_screen(req)})
                elif self.path == "/api/daily" and req.get("action") == "midday_apply":
                    res = midday_screen(req)
                    msg = f"画面: {res['date']} の昼の組み直し"
                elif self.path == "/api/daily" and req.get("action") == "week_schedule":
                    res = week_schedule_apply(req)
                    msg = "画面: 週の時間割を更新"
                elif self.path == "/api/daily" and req.get("action") == "morning_ok":   # parts/31_plan_draft.py
                    res = plan_morning_ok(req["date"])
                    msg = f"画面: {res['date']} の朝の確認（変更なし）"
                elif self.path == "/api/daily" and req.get("action") == "quick_review":   # parts/35_quick_review.py
                    res = quick_review_apply(req.get("date"), req.get("items"), req.get("note") or "")
                    msg = f"画面: {res['date']} の1分の棚卸（できた {len(res['done'])}件・持ち越し {len(res['carry'])}件）"
                elif self.path == "/api/daily" and req.get("action") == "confirm_draft":   # parts/31_plan_draft.py
                    res = plan_draft_confirm(req["date"])
                    msg = f"画面: {res['date']} の自動の下書きを確定"
                elif self.path == "/api/daily":
                    with worklog_lock():
                        if "expected_blocks" in req:
                            current = parse_daily_text(_daily_text(to_date(req["date"])) or "")["blocks"]
                            if current != req["expected_blocks"]:
                                raise ValueError("予定が変わりました。新しい案を確認してください")
                        res = save_daily(req["date"], req["blocks"], req.get("change") or "")
                    msg = f"画面: {res['date']} の時間割 {req.get('change') or ''}".strip()
                elif self.path == "/api/task":
                    with worklog_lock():
                        res = task_action(req)
                        operation_record(self.path, req, res, self.headers.get("X-Screen-AI"))
                        if req.get("action") == "add" and self.headers.get("X-Bridge-Remote") == "limited":
                            _UNDO.pop(res.pop("undo"), None)   # 通常権限の端末には追加だけを許可する
                    msg = f"画面: {res['id']} " + {"add": "を追加", "nudge": "を催促", "work_start": "の作業開始", "work_log": "の作業を記録", "triage": "の期限超過を振り分け", "backlog": "のバックログを手入れ"}.get(req.get("action"), "を編集")
                else:
                    res = set_status(req["id"], req["status"], note=req.get("note") or "",
                                     waiting_for=req.get("waiting_for"), next_up=req.get("next_up") is True)
                    msg = f"画面: {res['id']} を{STATUS_JA[res['to']]}に"
                if self.path != "/api/task" and not req.get("undo"):
                    operation_record(self.path, req, res, self.headers.get("X-Screen-AI"))
                refresh_outputs()
                with _BACKUP_LOCK:
                    backup(msg)
                return self._json(200, {"result": res, "data": app_payload()})
            except Exception as ex:
                import request_ids
                return self._json(409 if isinstance(ex, request_ids.RequestConflict) else 400, {"error": str(ex)})

    import threading
    import skill_grow
    import security_watch
    _BACKUP_LOCK = threading.Lock()
    _APPS_LOCK = threading.Lock()
    _recur_day = []

    def growth_folders():
        return [str(f["path"]) for f in work_folders() if not f.get("read_only")]

    def recur_once():  # 定常タスクの自動生成は1日1回
        today = dt.date.today()
        if _recur_day == [today]:
            return
        _recur_day[:] = [today]
        try:
            rec_cleanup()   # 古い録音・録画も1日1回消す
        except Exception as ex:
            sys.stderr.write(f"録音の片付け 失敗: {ex}\n")
        try:
            if local_off("recurring"):   # この PC では作らない（data/local.yaml の skip。2台で使うとき、もう1台が作る）
                return
            if pcsync_on():   # 先に、ほかの PC の変更を取り込む（もう1台が今日の分を作っていたら、二重に作らない）
                pcsync_pull(refresh=False)
            made = generate_recurring(today)
            if made:
                with _BACKUP_LOCK:
                    backup("定常タスクを追加: " + "、".join(made))
        except Exception as ex:
            sys.stderr.write(f"recur 失敗: {ex}\n")

    def plan_draft_saved(r):  # after an automatic draft: refresh the screen data and back up
        refresh_outputs()
        with _BACKUP_LOCK:
            backup(f"計画の自動下書き: {r['day']}")

    def icons_bg():  # まだアイコンの無いランチャー項目だけ、裏で取る
        try:
            refresh_icons()
        except Exception as ex:
            sys.stderr.write(f"icons 失敗: {ex}\n")

    def busy() -> bool:   # 起動し直すと困る処理（チャット・スキル改善・依頼の途中）
        # 承認カードの窓口（tools/chat_approve.py）は serve の中にある。AI のプロセスが残っているあいだは起動し直さない
        return (any(not job["done"] or job.get("saving") or job.get("naming") or job.get("bot_request") or job.get("bot_continuation") or job.get("request_batch")
                    or (job.get("proc") is not None and job["proc"].poll() is None)
                    for job in CHAT_JOBS.copy().values())
                or skill_grow.running(ROOT) or spare_running() or bot_requests_in_progress() or bool(work_job_running()))

    def stop_busy() -> None:
        with _CHAT_LOCK:
            for jid, job in CHAT_JOBS.items():
                proc = job.get("proc")
                if not job["done"] and proc is not None and proc.poll() is None:
                    try:
                        chat_stop(jid)
                    except ProcessLookupError:
                        pass
        import chat_held
        chat_held.end_waiting()
        if bot_requests_in_progress():
            bots_obj().stop_requested()

    class DesktopHTTPServer(ThreadingHTTPServer):
        # On a cold start WebView2 requests many assets at once. The bundled
        # Python's default backlog of five can refuse connections on Windows.
        request_queue_size = 128

    server = DesktopHTTPServer if managed_desktop else ThreadingHTTPServer
    updater = mac_update.Updater.for_server(APP, busy, _CHAT_LOCK) or update_notice.Notice.for_server(APP, GEN / "update-check.json")
    with server(("127.0.0.1", port), partial(H, directory=str(APP / "app"))) as httpd:
        recur_once()
        _migrate_old_outputs()
        import ai_history
        threading.Thread(target=ai_history.maintain, args=(ROOT,), daemon=True).start()
        threading.Thread(target=icons_bg, daemon=True).start()
        threading.Thread(target=lambda: deps_status(), daemon=True).start()
        threading.Thread(target=gcal_push_loop, daemon=True).start()   # 時間割を Google カレンダーへ（preferences.gcal_push のときだけ）
        threading.Thread(target=plan_draft_loop, args=(plan_draft_saved,), daemon=True).start()   # 計画の自動下書き（棚卸の無い夜・計画の無い朝。parts/31_plan_draft.py）
        threading.Thread(target=plan_notify_loop, daemon=True).start()   # 計画の通知（OS の通知。preferences.notify_os のときだけ鳴る）
        if monitor is not None:
            threading.Thread(target=monitor.run, args=(lambda: builtin_active("pc"),), name="pc-monitor", daemon=True).start()
        for disk in disks.values():
            threading.Thread(target=disk.run, args=(lambda: builtin_active("pc"),), name="pc-disk-weekly", daemon=True).start()
        threading.Thread(target=bots_loop, daemon=True).start()   # AI の bot（data/bots/ の enabled のものを決めた時刻に。parts/27_bots.py）
        threading.Thread(target=chat_requests_loop, daemon=True).start()
        import cli_updates
        threading.Thread(target=cli_updates.loop, args=(GEN, net_quiet), name="cli-updates", daemon=True).start()
        threading.Thread(target=meeting_ahead_loop, args=(_BACKUP_LOCK,), name="autonomous-drafts", daemon=True).start()
        threading.Thread(target=routines_loop, name="routines", daemon=True).start()   # work the person turned on in Settings > Automatic (parts/42_routines.py)
        threading.Thread(target=spare_loop, name="spare-queue", daemon=True).start()   # read-only work on quota about to expire (parts/38_spare_queue.py)
        threading.Thread(target=skill_grow.loop, args=(ROOT, growth_folders, load_profile), daemon=True).start()
        import github_watch
        threading.Thread(target=github_watch.loop, args=(ROOT,), daemon=True).start()
        threading.Thread(target=security_watch.loop, args=(ROOT, _BACKUP_LOCK, backup), daemon=True).start()
        import pack_revoke   # withdrawn packs: once after start, then daily, only with packs from outside the app
        threading.Thread(target=pack_revoke.loop, args=(ROOT, _BACKUP_LOCK,
                         lambda res: (build_app(), backup("パックの取り下げを反映")), net_quiet), daemon=True).start()
        threading.Thread(target=slack_listen, daemon=True).start()   # Slack の bot（つないだときだけ。tools/slack_link.py）
        refresh_outputs()
        backup("自動バックアップ: serve 起動時")
        threading.Thread(target=task_sync_loop, daemon=True).start()   # tasks shared through Cloud (parts/54_task_sync.py)
        threading.Thread(target=pcsync_loop, daemon=True).start()   # PC 間の同期（リモートがあるときだけ。起動してすぐ取り込み、あとは数分おき。parts/26_pcsync.py）
        import remote
        threading.Thread(target=remote.run_in_serve, args=(ROOT, port), daemon=True).start()   # スマホの入口と Azure Relay（preferences.remote のときだけ。tools/remote.py）
        import core_edits
        threading.Thread(target=core_edits.loop, args=(APP, ROOT), daemon=True).start()   # files edited inside the core (updates replace them)
        import autoreload
        autoreload.start(APP / "tools", lambda: busy() or bool(updater and updater.status()["phase"] == "installing"), stop_busy)
        if updater:
            if isinstance(updater, mac_update.Updater):
                updater.before_switch = lambda: core_edits.save(APP, ROOT)
                mac_update.cleanup_previous(updater.app, APP)
                updater.find_previous()
            threading.Thread(target=updater.poll, args=(net_quiet,), daemon=True).start()
        if managed_desktop:
            def close_with_desktop():
                # The pipe closes on normal exit and when the launcher crashes.
                try:
                    with os.fdopen(desktop_pipe, "rb", buffering=0) as pipe:
                        pipe.read(1)
                finally:
                    try:
                        stop_busy()
                    finally:
                        httpd.shutdown()

            threading.Thread(target=close_with_desktop, daemon=True).start()
        print(f"DayShirube 編集モード: http://localhost:{port}/   （止めるときは Ctrl+C）", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if sys.platform == "win32" and (terminal := sys.modules.get("terminal")):
                terminal.close_all()
