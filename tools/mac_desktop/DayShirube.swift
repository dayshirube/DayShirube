// DayShirube.app の本体（tools/mac_app.py が swiftc で組み立てる）。
// 同梱の Python で first_run.py --from-app --window を動かし（serve は今までどおり LaunchAgent で裏に残る）、
// 出てきた DAYSHIRUBE_READY=<URL> を自分の窓（WKWebView）で開く。ブラウザは開かない。
// 設計: docs/release.md の「Mac のアプリ」。チャットの右パネルの Web は、2枚目の WKWebView（Panel）を重ねて出す（画面側は app/js/features/chat-web-native.js）。
//
// 試験用の引数（普段は使わない）:
//   --url <URL>        Python を動かさず、このアドレスを開く（画面だけの確認）
//   --snapshot <png>   開いて落ち着いたら窓の画像を保存して終わる
//   --features         開いたページで、音声・マイク・クリップボードなどの機能が使えるかを標準出力に出して終わる
//   --demo-web <URL>   開いたら右パネルの Web でこのページを出し、重ねた窓の画像（--snapshot の保存先）を残して終わる
//                      （DAYSHIRUBE_DEMO_PANEL_JS: 12 秒後に右パネルのページで動かす JS。試験用のログインフォームに入れて送るなど）
//   --demo-quick       run DAYSHIRUBE_DEMO_JS on the page, show the password quick window, save its image to --snapshot and quit
//   --workspace/--port そのまま first_run.py へ渡す
import AppKit
import Carbon.HIToolbox
import CryptoKit
import LocalAuthentication
import Security
import WebKit

let HOME = NSHomeDirectory()
let APP_NAME = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "DayShirube"   // "DayShirube Dev" for the development app (tools/dev_app.py)
let IS_DEV = APP_NAME == "DayShirube Dev"
let LOG_PATH = HOME + "/Library/Logs/DayShirube.log"
let PYTHON_PAGE = URL(string: "https://www.python.org/downloads/macos/")!
let ZOOM_KEY = "dayshirube.pageZoom"
let THEME_KEY = "dayshirube.startupTheme"
let OPEN_NOTE = Notification.Name("com.dayshirube.app.open")   // posted by the notification helper (tools/macnotify_main.m) on a click
let SAFARI_NAME = "Version/18.0 Safari/605.1.15"   // Google などが古いブラウザ扱いしないよう、Safari と同じ名乗りにする
let PANEL_STORE = UUID(uuidString: "6F1D2C55-6A4E-4C1B-9E55-0D5B1E7A9C01")!   // 右パネル専用のクッキーの置き場（macOS 14 以降。DayShirube の画面とは分ける）

func log(_ s: String) {
  let line = "[window] " + s + "\n"
  FileHandle.standardError.write(line.data(using: .utf8)!)
  appendLog(line)
}

func appendLog(_ text: String) {
  try? FileManager.default.createDirectory(atPath: (LOG_PATH as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
  if !FileManager.default.fileExists(atPath: LOG_PATH) { FileManager.default.createFile(atPath: LOG_PATH, contents: nil) }
  if let h = FileHandle(forWritingAtPath: LOG_PATH), let d = text.data(using: .utf8) { h.seekToEndOfFile(); h.write(d); try? h.close() }
}

func machine() -> String {
  var u = utsname(); uname(&u)
  return withUnsafePointer(to: &u.machine) { $0.withMemoryRebound(to: CChar.self, capacity: 256) { String(cString: $0) } }
}

// 画面（localhost の DayShirube）と、その中の枠だけを自分の窓で開く。ほかのアドレスは普段のブラウザへ。
func isLocal(_ u: URL, port: Int?) -> Bool {
  guard let h = u.host, ["localhost", "127.0.0.1", "[::1]", "::1"].contains(h) else { return false }
  return port == nil || u.port == port
}

enum CoreError: Error { case message(String) }

// ---- 本体（Python）を動かして、URL を受け取る ----
final class Core {
  var process: Process?
  let extra: [String]
  init(extra: [String]) { self.extra = extra }

  func python() throws -> String {
    let res = Bundle.main.resourcePath ?? ""
    let bundled = "\(res)/python-\(machine())/bin/python3"
    if FileManager.default.isExecutableFile(atPath: bundled) { return bundled }
    // Probing Apple's python3 stub would request Command Line Tools.
    for dir in ["\(HOME)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin"] {
      let p = dir + "/python3"
      guard FileManager.default.isExecutableFile(atPath: p),
            URL(fileURLWithPath: p).resolvingSymlinksInPath().path != "/usr/bin/python3" else { continue }
      let probe = Process(); probe.executableURL = URL(fileURLWithPath: p)
      probe.arguments = ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"]
      probe.standardOutput = FileHandle.nullDevice; probe.standardError = FileHandle.nullDevice
      if (try? probe.run()) != nil { probe.waitUntilExit(); if probe.terminationStatus == 0 { return p } }
    }
    throw CoreError.message("DayShirube には Python 3.10 以上が要ります（Mac に最初から入っている Python は 3.9 で足りません）。開くページから macOS 用の Python を入れてから、もう一度開いてください。")
  }

  /// 起動して、READY の URL を返す（バックグラウンドのスレッドから呼ぶ）。
  func start(_ done: @escaping (Result<URL, CoreError>) -> Void) {
    let py: String
    do { py = try python() } catch let CoreError.message(m) { return done(.failure(.message(m))) } catch { return done(.failure(.message("\(error)"))) }
    let res = Bundle.main.resourcePath ?? ""
    let p = Process()
    p.executableURL = URL(fileURLWithPath: py)
    p.arguments = ["\(res)/bridge/tools/first_run.py", "--from-app", "--window"] + extra
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = ["\(HOME)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].joined(separator: ":")
    env["PYTHONPYCACHEPREFIX"] = "\(HOME)/Library/Caches/DayShirube/pycache"   // アプリの中に .pyc を書かない（署名が壊れる）
    p.environment = env
    let out = Pipe()
    p.standardOutput = out
    p.standardError = FileHandle(forWritingAtPath: LOG_PATH) ?? FileHandle.nullDevice
    if let h = p.standardError as? FileHandle { h.seekToEndOfFile() }
    do { try p.run() } catch { return done(.failure(.message("DayShirube を起動できませんでした: \(error.localizedDescription)"))) }
    process = p
    var finished = false
    var errorText: String?
    var buffer = Data()
    out.fileHandleForReading.readabilityHandler = { h in
      let chunk = h.availableData
      if chunk.isEmpty { h.readabilityHandler = nil; return }
      buffer.append(chunk)
      while let nl = buffer.firstIndex(of: 10) {
        let line = String(decoding: buffer[buffer.startIndex..<nl], as: UTF8.self)
        buffer.removeSubrange(buffer.startIndex...nl)
        appendLog(line + "\n")
        if line.hasPrefix("DAYSHIRUBE_READY="), !finished, let u = URL(string: String(line.dropFirst("DAYSHIRUBE_READY=".count))) { finished = true; done(.success(u)) }
        if line.hasPrefix("DAYSHIRUBE_ERROR="), let d = String(line.dropFirst("DAYSHIRUBE_ERROR=".count)).data(using: .utf8),
           let m = try? JSONSerialization.jsonObject(with: d, options: .fragmentsAllowed) as? String { errorText = m }
      }
    }
    DispatchQueue.global().async {
      p.waitUntilExit()
      if !finished { finished = true; done(.failure(.message(errorText ?? "DayShirube を開けませんでした（ログ: \(LOG_PATH)）"))) }
    }
  }
}


// ---- Saved passwords for the right-panel Web (Mac keychain only) ----
// Passwords stay between this app and the keychain: never sent to the server, the workspace, Cloud or the AI.
// Items are internet passwords marked with our creator code, so only DayShirube's own entries are listed.
let NEVER_SAVE_KEY = "dayshirube.passwordNeverSave"
enum Vault {
  static let creator = NSNumber(value: 0x44536872 as UInt32)   // 'DShr'
  static func query(_ host: String? = nil, _ account: String? = nil) -> [String: Any] {
    var q: [String: Any] = [kSecClass as String: kSecClassInternetPassword, kSecAttrCreator as String: creator, kSecAttrProtocol as String: kSecAttrProtocolHTTPS]
    if let host { q[kSecAttrServer as String] = host }
    if let account { q[kSecAttrAccount as String] = account }
    return q
  }
  static func list(_ host: String? = nil) -> [(host: String, account: String)] {
    var q = query(host); q[kSecMatchLimit as String] = kSecMatchLimitAll; q[kSecReturnAttributes as String] = true
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let items = out as? [[String: Any]] else { return [] }
    return items.map { (host: $0[kSecAttrServer as String] as? String ?? "", account: $0[kSecAttrAccount as String] as? String ?? "") }
      .sorted { ($0.host, $0.account) < ($1.host, $1.account) }
  }
  static func password(_ host: String, _ account: String) -> String? {
    var q = query(host, account); q[kSecMatchLimit as String] = kSecMatchLimitOne; q[kSecReturnData as String] = true
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
    return String(data: d, encoding: .utf8)
  }
  @discardableResult static func save(_ host: String, _ account: String, _ pw: String) -> Bool {
    SecItemDelete(query(host, account) as CFDictionary)
    var q = query(host, account)
    q[kSecValueData as String] = Data(pw.utf8)
    q[kSecAttrLabel as String] = "DayShirube: \(host)"
    return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
  }
  static func remove(_ host: String, _ account: String) { SecItemDelete(query(host, account) as CFDictionary) }
}

// ---- Touch ID for the password ledger (packs/passwords) ----
// The screen hands over the ledger's data key once, after the passphrase was typed. It is sealed to a Secure Enclave key that
// only works after a fingerprint check, so other programs of this user cannot open it even with the stored file.
// A changed set of fingerprints kills the key, and after two weeks the passphrase is asked again so that it is not forgotten.
enum TouchVault {
  static let maxAge: TimeInterval = 14 * 24 * 3600
  static func prefKey(_ vault: String) -> String { "dayshirube.vaultTouch." + vault }
  static func info(_ vault: String) -> Data { Data(("dayshirube-vault-touch-v1|" + vault).utf8) }
  static func available() -> Bool { SecureEnclave.isAvailable && LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) }
  static func stored(_ vault: String) -> [String: Any]? {
    guard !vault.isEmpty, let d = UserDefaults.standard.dictionary(forKey: prefKey(vault)), let at = d["at"] as? Date else { return nil }
    let age = Date().timeIntervalSince(at)
    if age < 0 || age > maxAge { forget(vault); return nil }
    return d
  }
  static func forget(_ vault: String) { UserDefaults.standard.removeObject(forKey: prefKey(vault)) }
  static func key(_ secret: SharedSecret, _ vault: String) -> SymmetricKey {
    secret.hkdfDerivedSymmetricKey(using: SHA256.self, salt: Data(), sharedInfo: info(vault), outputByteCount: 32)
  }
  static func enroll(_ vault: String, _ raw: Data) -> Bool {
    guard available(), !vault.isEmpty, raw.count == 32,
          let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil) else { return false }
    do {
      let own = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access), once = P256.KeyAgreement.PrivateKey()
      let box = try AES.GCM.seal(raw, using: key(try once.sharedSecretFromKeyAgreement(with: own.publicKey), vault), authenticating: info(vault))
      UserDefaults.standard.set(["key": own.dataRepresentation, "peer": once.publicKey.rawRepresentation, "box": box.combined!, "at": Date()] as [String: Any], forKey: prefKey(vault))
      return true
    } catch { log("Touch ID を登録できませんでした: \((error as NSError).code)"); return false }
  }
  // Calls back on the main thread with the data key, or nil and whether the enrolment is gone for good
  static func open(_ vault: String, _ reason: String, _ done: @escaping (Data?, Bool) -> Void) {
    guard let d = stored(vault), let k = d["key"] as? Data, let p = d["peer"] as? Data, let b = d["box"] as? Data else { done(nil, true); return }
    let context = LAContext(); context.localizedFallbackTitle = ""   // no Mac password here: the screen offers the passphrase instead
    context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, _ in
      var raw: Data?, gone = false
      if ok {
        do {
          let own = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: k, authenticationContext: context)
          let secret = try own.sharedSecretFromKeyAgreement(with: try P256.KeyAgreement.PublicKey(rawRepresentation: p))
          raw = try AES.GCM.open(try AES.GCM.SealedBox(combined: b), using: key(secret, vault), authenticating: info(vault))
        } catch { log("Touch ID の鍵を使えませんでした: \((error as NSError).code)"); gone = true }
      }
      DispatchQueue.main.async { if gone { forget(vault) }; done(raw, gone) }
    }
  }
}

// Copy a secret so that clipboard managers skip it, and clear it after a minute unless something else was copied meanwhile
let CONCEALED = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
var copiedSecret = -1
func copySecret(_ text: String) {
  let board = NSPasteboard.general
  board.clearContents()
  board.setString(text, forType: .string); board.setString("", forType: CONCEALED)
  let mine = board.changeCount
  copiedSecret = mine
  DispatchQueue.main.asyncAfter(deadline: .now() + 60) { if board.changeCount == mine { board.clearContents() } }
}
// Quitting cancels the timer above, so clear it then
func clearCopiedSecret() { if copiedSecret == NSPasteboard.general.changeCount { NSPasteboard.general.clearContents() } }

// Runs in an isolated script world (page scripts cannot see it or its message handler), in the main frame only.
// When a login form is sent, it passes the user name and password to the app, which asks whether to save them.
// Two-step logins (user name page, then password page): the first step passes only the user name (step "user"),
// and the script tells the app when a password field shows up (step "pwfield"), so a confirmed fill can finish the second step.
let PW_CAPTURE_JS = #"""
(() => {
  let last = '', lastUser = '', shown = false, timer = 0;
  const users = 'input[type=email], input[type=text], input[type=tel], input:not([type]), input[autocomplete~=username]';
  const visible = (e) => e.getClientRects().length > 0;
  const userLike = (e) => e.type === 'email' || /username|email/.test(e.autocomplete || '') || /user|mail|login|account|identifier/i.test(e.name + ' ' + e.id);
  const post = (m) => window.webkit.messageHandlers.dsPw.postMessage(m);
  // Only pair fields in one form. A lone login, or "current + new", is never a confirmation pair.
  const fields = () => [...document.querySelectorAll('input[type=password]')].filter(e =>
    visible(e) && !e.disabled && !e.readOnly && getComputedStyle(e).visibility === 'visible');
  const hint = e => [e.name, e.id, e.placeholder, e.getAttribute('aria-label'), ...[...e.labels || []].map(l => l.textContent)].join(' ');
  const current = e => e.autocomplete.includes('current-password') || /current|old.?pass|old.?pw|現在|今の|古い/i.test(hint(e));
  const fresh = e => e.autocomplete.includes('new-password') || /new.?pass|new.?pw|新しい|新規|パスワードの作成/i.test(hint(e));
  const repeat = e => /confirm|repeat|again|確認|再入力/i.test(hint(e));
  const targets = list => {
    if (!list.length || list.length > 3 || list.some(e => e.form !== list[0].form)) return [];
    const next = current(list[0]) || (list.length === 3 && fresh(list[1])) ? list.slice(1) : list;
    if (!next.length || next.some(current) || repeat(next[0])) return [];
    if (next.length === 1 && fresh(next[0])) return next;
    if (next.length === 2 && (repeat(next[1]) || (fresh(next[0]) && fresh(next[1])))) return next;
    return [];
  };
  // This function and the field references live only in WKContentWorld.defaultClient.
  let offered = [], token = '', generated = null;
  const unchanged = next => next.length === offered.length && next.every((e, i) => e === offered[i]);
  const lengthFor = next => {
    const min = Math.max(12, ...next.map(e => e.minLength));
    const max = Math.min(128, ...next.map(e => e.maxLength < 0 ? 128 : e.maxLength));
    return min > max ? 0 : Math.min(max, Math.max(min, 20));
  };
  globalThis.dsFillNew = (ticket, value, user) => {
    const next = targets(fields());
    if (!ticket || ticket !== token || !unchanged(next) || !next.length || next.some(e => e.value) ||
        value.length !== lengthFor(next)) return false;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const e of next) set.call(e, value);
    generated = { inputs: next, user };
    for (const e of next) {
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }
    watch();
    return next.every(e => e.isConnected && e.value === value);
  };
  globalThis.dsLoginField = () => {
    const list = fields();
    if (!list.length) return null;
    if (current(list[0])) return list[0];
    return list.length === 1 && !fresh(list[0]) && !repeat(list[0]) ? list[0] : false;
  };
  const grab = () => {
    // Sites may switch both fields to text when the user reveals the password.
    const list = fields();
    const filled = generated?.inputs.every(e => e.isConnected && visible(e) && ['text', 'password'].includes(e.type));
    const next = filled ? generated.inputs : targets(list);
    const pw = next[0] || (list.length === 1 && !repeat(list[0]) ? list[0] : null);
    if ((list.length || next.length) && (!pw || !pw.value || next.some(e => e.value !== pw.value))) return;
    if (!pw) {
      const f = [...document.querySelectorAll(users)].find((e) => e.value && visible(e) && userLike(e));
      if (f && f.value !== lastUser) { lastUser = f.value; post({ step: 'user', u: f.value.slice(0, 200) }); }
      return;
    }
    const before = [...(pw.form || document).querySelectorAll(users)].filter((e) => e.value && (e.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING));
    const u = (filled && generated.user) || (before.filter(userLike).pop() || (!next.length && before.pop()) || {}).value || '';
    const key = u + '\n' + pw.value; if (key === last) return; last = key;
    window.webkit.messageHandlers.dsPw.postMessage({ u: u.slice(0, 200), p: pw.value.slice(0, 1000) });
  };
  addEventListener('submit', grab, true);
  addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('button, input[type=submit], [role=button]')) grab(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement && (e.target.type === 'password' || userLike(e.target))) grab(); }, true);
  let offeredLength = 0;
  const watch = () => {
    clearTimeout(timer); timer = 0;
    if (generated && generated.inputs.every(e => !e.isConnected || !e.value)) generated = null;
    const has = !!globalThis.dsLoginField();
    const next = targets(fields()), length = lengthFor(next);
    const ready = !generated && length && next.every(e => !e.value) ? next : [];
    if (!unchanged(ready) || (token && length !== offeredLength)) {
      offered = ready;
      offeredLength = length;
      token = ready.length ? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-') : '';
      post({ step: 'create', token, length, count: ready.length });
    }
    if (has && !shown) post({ step: 'pwfield' });
    shown = has;
  };
  addEventListener('input', e => { if (e.target.type === 'password' || generated?.inputs.includes(e.target)) watch(); }, true);
  new MutationObserver(() => { if (!timer) timer = setTimeout(watch, 250); })
    .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'type', 'autocomplete', 'disabled', 'readonly', 'maxlength', 'minlength'] });
  watch();
})();
"""#
// Fills the visible login form (the user name field before the password field). The values come in as arguments, not script text.
let PW_FILL_JS = #"""
const vis = (e) => e && !e.disabled && !e.readOnly && e.getClientRects().length > 0;
const set = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
if (!globalThis.dsLoginField) return 0;
const pw = globalThis.dsLoginField();
if (pw === false) return 0;
const all = [...document.querySelectorAll('input[type=email], input[type=text], input[type=tel], input:not([type]), input[autocomplete~=username]')].filter(vis);
const user = pw ? all.filter((e) => e.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop()
  : all.find((e) => /user|mail|login|account|identifier/i.test(e.name + ' ' + e.id + ' ' + e.autocomplete)) || all[0];
if (user && u) set(user, u);
if (pw) { set(pw, p); pw.focus(); } else if (user) user.focus();
return (user ? 1 : 0) + (pw ? 2 : 0);
"""#
// The script message handler keeps its target weakly (WKUserContentController holds handlers strongly)
final class WeakHandler: NSObject, WKScriptMessageHandler {
  weak var target: WKScriptMessageHandler?
  init(_ t: WKScriptMessageHandler) { target = t }
  func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(u, didReceive: m) }
}

// ---- 右パネルの Web: タブごとに1枚の WKWebView（DayShirube の画面の上に重ねる） ----
// Fixed operations in an isolated world. No script or selector comes from the chat.
let WEB_ASSIST_WORLD = WKContentWorld.world(name: "DayShirubeWebAssist")
let WEB_ASSIST_JS = #"""
const { action, origin, job, ref, label, value, background } = request;
const fail = error => ({error});
if (location.origin !== origin || location.protocol !== "https:" || (!background && document.hidden) || window !== top)
  return fail("The approved site is not visible.");
const visible = el => el.isConnected && el.getClientRects().length &&
  getComputedStyle(el).visibility === "visible" && !el.closest('[hidden],[inert],[aria-hidden=true]');
if (/\/(login|signin|sign-in|sso|authorize|oauth2?|saml2?)(?:[/.]|$)/i.test(location.pathname)) return fail("Login requires the person.");
if (!document.body || document.readyState === "loading") return fail("Page is loading.");
if ([...document.querySelectorAll('input[type=password],input[autocomplete*="one-time-code" i],input[autocomplete*="cc-" i]')].some(visible))
  return fail("Login, verification and payment forms require the person.");
const compact = s => (s || "").replace(/\s+/g," ").trim();
const sensitive = /pass(word|code|key)|secret|token|pin\b|otp|verification|2fa|security.code|credit.card|card.number|cvv|cvc|api.key|one.time|パスワード|パスコード|暗証|認証|秘密|カード番号|確認コード|合言葉|ワンタイム|セキュリティコード|(?:^|\D)\d{6}(?:\D|$)/i;
function describe(el) {
  const input = el.matches("input,textarea,select");
  const caption = el.labels?.[0];
  if (el.isContentEditable || el.closest('pre,code,[role=textbox],[contenteditable]') ||
      [el, caption].some(node => node?.querySelector('textarea,select,[contenteditable],[role=textbox],code,pre'))) return null;
  const name = compact(el.getAttribute("aria-label") || (caption && visible(caption) && caption.innerText) ||
    (input ? el.placeholder : el.innerText) || el.title);
  if (!name || name.length > 90 || sensitive.test(name+" "+el.id+" "+(el.name||"")+" "+(el.autocomplete||""))) return null;
  const fillable = el.matches("input") && ["text","search","email","url"].includes(el.type) &&
    ["","off","on","name","email","given-name","family-name","url"].includes(el.autocomplete)
    && !el.readOnly && !el.disabled && !el.value && !el.form?.querySelector('[type=password]');
  return {name, fillable};
}
if (action === "web-look") {
  const refs = new Map(), lines = [];
  globalThis.dsWebSnapshot = { refs, job, url: location.href };
  for (const el of document.querySelectorAll("button,a[href],input,textarea,select,[role=button],[role=tab],[role=link]")) {
    if (refs.size >= 90 || lines.join("").length > 6500) break;
    if (!visible(el)) continue;
    const info = describe(el);
    if (!info) continue;
    const id = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    if (refs.has(id)) continue;
    refs.set(id, {el, name:info.name, fillable:info.fillable, type:el.type, form:el.form});
    lines.push("["+id+"] "+(info.fillable ? "field" : "review")+" "+info.name);
  }
  // Read rendered labels and text, never attributes containing values, links, or editable content.
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let text = "", count = 0;
  while (walk.nextNode() && text.length < 4600 && ++count < 12000) {
    const el = walk.currentNode.parentElement;
    if (!el || el.isContentEditable || el.closest("script,style,noscript,textarea,select,input,pre,code,[role=textbox]") || !visible(el)) continue;
    const line = compact(walk.currentNode.data);
    if (line && !sensitive.test(line)) text += line.slice(0,500)+"\n";
  }
  return {screen:origin+"\n"+lines.join("\n")+"\n"+text.slice(0,4600)};
}
const snap = globalThis.dsWebSnapshot, item = snap?.refs.get(ref);
if (!item || snap.job !== job || snap.url !== location.href || !visible(item.el) ||
    item.name !== label || describe(item.el)?.name !== label) return fail("Stale target. Use web-look again.");
const el = item.el;
if (action === "web-fill") {
  if (!item.fillable || item.type !== el.type || item.form !== el.form || !describe(el).fillable || !value || value.length > 160 || (el.maxLength >= 0 && value.length > el.maxLength))
    return fail("Only empty ordinary fields can be filled.");
  snap.refs.delete(ref);
  el.value = value;
  el.dispatchEvent(new Event("input",{bubbles:true}));
  return el.value === value ? {screen:"Field filled. No button pressed."} : fail("Could not verify the field.");
}
if (action !== "web-review") return fail("Unsupported operation.");
el.scrollIntoView({block:"center"});
el.animate([{outline:"4px solid #007aff"},{outline:"4px solid #ff9800"}],
                         {duration:1000,iterations:12,direction:"alternate"});
return {screen:"Highlighted for the person. No button pressed."};
"""#

final class Panel: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
  let id: String
  let view: WKWebView
  var observers: [NSKeyValueObservation] = []
  var onState: ((Panel) -> Void)?
  var downloads: [ObjectIdentifier: URL] = [:]
  // The AI works on this page while the person is elsewhere: it stays out of sight and must not open windows over their work.
  var behind = false
  var rest: DispatchWorkItem?

  init(id: String, zoom: CGFloat) {
    self.id = id
    let c = WKWebViewConfiguration()
    if #available(macOS 14.0, *) { c.websiteDataStore = WKWebsiteDataStore(forIdentifier: PANEL_STORE) }   // 古い macOS では、画面と同じ置き場
    c.applicationNameForUserAgent = SAFARI_NAME
    c.userContentController.addUserScript(WKUserScript(source: PW_CAPTURE_JS, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
    view = WKWebView(frame: .zero, configuration: c)
    super.init()
    c.userContentController.add(WeakHandler(self), contentWorld: .defaultClient, name: "dsPw")
    view.navigationDelegate = self
    view.uiDelegate = self
    view.allowsBackForwardNavigationGestures = true
    if zoom != 1 { view.pageZoom = zoom }
    if ProcessInfo.processInfo.environment["DAYSHIRUBE_APP_INSPECT"] != nil, #available(macOS 13.3, *) { view.isInspectable = true }
    observers.append(view.observe(\.title) { [weak self] _, _ in self.map { $0.onState?($0) } })
    observers.append(view.observe(\.url) { [weak self] _, _ in self.map { $0.onState?($0) } })
    observers.append(view.observe(\.isLoading) { [weak self] _, _ in self.map { $0.onState?($0) } })
    observers.append(view.observe(\.canGoBack) { [weak self] _, _ in self.map { $0.onState?($0) } })
    observers.append(view.observe(\.canGoForward) { [weak self] _, _ in self.map { $0.onState?($0) } })
  }

  // ---- saving a password after a login form was sent ----
  var onCredential: ((String, String, String) -> Void)?   // host, user, password
  var creation: [String: Any] = [:]
  var pending: (host: String, user: String, pw: String)?
  var lastUser: (host: String, user: String, at: Date)?   // the first step of a two-step login (kept 10 minutes)
  var armed: (host: String, user: String, pw: String, until: Date)?   // a confirmed fill waiting for the password page (2 minutes)
  func userFor(_ host: String) -> String? {
    guard let l = lastUser, l.host == host, Date().timeIntervalSince(l.at) < 600 else { return nil }
    return l.user
  }
  func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
    let o = m.frameInfo.securityOrigin
    guard m.name == "dsPw", m.frameInfo.isMainFrame, o.protocol == "https", !o.host.isEmpty, let b = m.body as? [String: Any] else { return }
    switch b["step"] as? String {
    case "user":
      if let user = b["u"] as? String, !user.isEmpty { lastUser = (o.host, user, Date()) }
      return
    case "create":
      creation = [:]
      if let token = b["token"] as? String, !token.isEmpty, let length = b["length"] as? Int, let count = b["count"] as? Int {
        creation = ["token": token, "length": length, "count": count, "host": o.host]
        armed = nil
      }
      onState?(self)
      return
    case "pwfield":
      guard let a = armed else { return }
      armed = nil
      if a.host == o.host, Date() < a.until { fill(host: a.host, user: a.user, pw: a.pw) }
      return
    default: break
    }
    guard let pw = b["p"] as? String, !pw.isEmpty else { return }
    let user = (b["u"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? userFor(o.host) ?? ""
    pending = (o.host, user, pw)
    // Offer once the form is gone (signed in) or the next page has loaded; not while the password field is still filled in
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
      self?.view.evaluateJavaScript("[...document.querySelectorAll('input[type=password]')].some((e) => e.value && e.getClientRects().length)", in: nil, in: .defaultClient) { r in
        if case .success(let v) = r, (v as? Bool) == true { return }
        self?.offerPending()
      }
    }
  }
  func offerPending() {
    guard let p = pending else { return }
    pending = nil
    onCredential?(p.host, p.user, p.pw)
  }
  // Fill the login form with a saved password (after the owner confirmed with Touch ID or the Mac password)
  // Only the user name page was there: keep the password for 2 minutes and fill it when the password page shows up.
  func fill(host: String, user: String, pw: String) {
    guard view.url?.host == host, view.url?.scheme == "https" else { return }   // the page moved to another site meanwhile
    view.callAsyncJavaScript(PW_FILL_JS, arguments: ["u": user, "p": pw], in: nil, in: .defaultClient) { [weak self] r in
      guard case .success(let v) = r else { return }
      let got = (v as? NSNumber)?.intValue ?? 0
      if got == 0 { log("右パネル: 入力欄が見つかりません") }
      self?.armed = got == 1 ? (host, user, pw, Date().addingTimeInterval(120)) : nil
    }
  }

  // Read the page: the selection if there is one, else the visible text (capped). Calls back with a JSON object.
  func extract(_ done: @escaping (String) -> Void) {
    let js = "JSON.stringify({ title: document.title, url: location.href, selection: String(getSelection()).slice(0, 30000), text: (document.body ? document.body.innerText : '').slice(0, 30000) })"
    view.evaluateJavaScript(js) { r, _ in done((r as? String) ?? "null") }
  }

  // http・https だけ。メールのリンクなどは Mac の既定のアプリへ
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, preferences: WKWebpagePreferences, decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
    if a.shouldPerformDownload { return decisionHandler(behind ? .cancel : .download, preferences) }
    guard let u = a.request.url, let s = u.scheme?.lowercased() else { return decisionHandler(.cancel, preferences) }
    if ["http", "https", "about", "blob", "data"].contains(s) { return decisionHandler(.allow, preferences) }
    if behind { return decisionHandler(.cancel, preferences) }
    NSWorkspace.shared.open(u); decisionHandler(.cancel, preferences)
  }
  func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    let http = r.response as? HTTPURLResponse
    let attachment = (http?.value(forHTTPHeaderField: "Content-Disposition") ?? "").lowercased().hasPrefix("attachment")
    decisionHandler(r.isForMainFrame && (attachment || !r.canShowMIMEType) ? (behind ? .cancel : .download) : .allow)
  }
  // A link that opens a new window (target=_blank) becomes a new right-panel tab.
  // A script popup (window.open with a size, e.g. a login) stays in this panel.
  var onNewTab: ((URL) -> Void)?
  var icon = ""   // the page's icon address (sent to the screen for the tab)
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
    guard a.targetFrame == nil, !behind, let u = a.request.url else { return nil }
    if a.navigationType == .linkActivated && f.width == nil && f.height == nil, ["http", "https"].contains(u.scheme ?? "") { onNewTab?(u) } else { w.load(a.request) }
    return nil
  }
  func webView(_ w: WKWebView, didCommit n: WKNavigation!) {
    creation = [:]
    onState?(self)
  }
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    if pending != nil { offerPending() }
    let js = "(() => { const l = document.querySelector('link[rel~=\"icon\"], link[rel=\"apple-touch-icon\"]'); return l && l.href ? l.href : (location.protocol.startsWith('http') ? location.origin + '/favicon.ico' : ''); })()"
    w.evaluateJavaScript(js) { [weak self] r, _ in
      guard let self, let u = r as? String, u != self.icon else { return }
      self.icon = u; self.onState?(self)
    }
  }
  func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { showError(e) }
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { showError(e) }

  // A page that cannot be loaded shows a plain message with a retry button (instead of a blank panel).
  // The failed address is kept as the base URL, so the address bar and "reload" still point at it.
  func showError(_ e: Error) {
    let ns = e as NSError
    if ns.code == NSURLErrorCancelled || (ns.domain == "WebKitErrorDomain" && ns.code == 102) { return }   // cancelled, or turned into a download
    log("右パネル \(id) 失敗: \(e.localizedDescription)")
    guard let failed = (ns.userInfo[NSURLErrorFailingURLErrorKey] as? URL) ?? view.url else { return }
    func esc(_ t: String) -> String { t.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;") }
    let target = String(reflecting: failed.absoluteString)   // a quoted string, safe to place in the script
    let html = """
    <!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark">
    <style>body{font:15px -apple-system,system-ui,sans-serif;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center}
    main{max-width:420px;padding:24px}h1{font-size:18px;margin:0 0 8px}p{margin:6px 0;opacity:.7;overflow-wrap:anywhere}
    button{margin-top:14px;font:inherit;padding:6px 16px;border-radius:8px;border:1px solid #8884;background:#8881}</style>
    <main><h1>ページを開けませんでした</h1><p>\(esc(e.localizedDescription))</p><p>\(esc(failed.absoluteString))</p>
    <button onclick="location.href=\(esc(target))">もう一度読み込む</button></main>
    """
    view.loadHTMLString(html, baseURL: failed)
  }

  // ダウンロード: ~/Downloads に保存して Finder で示す
  func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler: @escaping (URL?) -> Void) {
    let dest = uniqueDownload(name)
    downloads[ObjectIdentifier(d)] = dest
    completionHandler(dest)
  }
  func downloadDidFinish(_ d: WKDownload) {
    if let u = downloads.removeValue(forKey: ObjectIdentifier(d)) { NSWorkspace.shared.activateFileViewerSelecting([u]) }
  }
  func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
    downloads.removeValue(forKey: ObjectIdentifier(d))
    let a = NSAlert(); a.messageText = "ダウンロードできませんでした"; a.informativeText = e.localizedDescription; a.runModal()
  }

  // JavaScript の確認・ファイル選択
  func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
    if behind { return completionHandler() }
    let a = NSAlert(); a.messageText = m; a.runModal(); completionHandler()
  }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    if behind { return completionHandler(false) }
    let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "キャンセル")
    completionHandler(a.runModal() == .alertFirstButtonReturn)
  }
  func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    if behind { return completionHandler(nil) }
    let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.canChooseDirectories = p.allowsDirectories
    completionHandler(o.runModal() == .OK ? o.urls : nil)
  }
  // 外のサイトのマイク・カメラは、そのつど確認する（許すのは DayShirube 自身の画面だけ）
  @available(macOS 12.0, *)
  func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(behind ? .deny : .prompt)
  }
}

// The panel's data store (its own on macOS 14+; older macOS shares the screen's, so DayShirube's own address is skipped)
func panelStore() -> WKWebsiteDataStore {
  if #available(macOS 14.0, *) { return WKWebsiteDataStore(forIdentifier: PANEL_STORE) }
  return WKWebsiteDataStore.default()
}
func panelOwn(_ host: String) -> Bool { ["localhost", "127.0.0.1", "::1", "[::1]"].contains(host.lowercased()) }

func uniqueDownload(_ name: String) -> URL {
  let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: HOME + "/Downloads")
  let safe = (name as NSString).lastPathComponent.isEmpty ? "download" : (name as NSString).lastPathComponent
  var dest = dir.appendingPathComponent(safe), n = 1
  let base = (safe as NSString).deletingPathExtension, ext = (safe as NSString).pathExtension
  while FileManager.default.fileExists(atPath: dest.path) { dest = dir.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)"); n += 1 }
  return dest
}

// ---- Quick window for passwords: a shortcut that works in every app ----
// The list and the secrets stay in the screen (packs/passwords/vault.js). This window asks for names, then for the one chosen
// value, and pastes it into the app that was in front. Pasting needs the Accessibility permission; without it, it copies.
let QUICK_OFF_KEY = "dayshirube.quickPasswordsOff"
let QUICK_LABEL = IS_DEV ? "⌃⇧⌘Space" : "⇧⌘Space"   // the development app runs beside the released one
let QUICK_MODS = UInt32(shiftKey | cmdKey | (IS_DEV ? controlKey : 0))

final class HotKey {
  private var ref: EventHotKeyRef?
  private static var fired: (() -> Void)?
  private static var installed = false
  var on: Bool { ref != nil }
  func register(_ action: @escaping () -> Void) -> Bool {
    if on { return true }
    HotKey.fired = action
    if !HotKey.installed {
      var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
      HotKey.installed = InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in DispatchQueue.main.async { HotKey.fired?() }; return noErr }, 1, &kind, nil, nil) == noErr
    }
    let status = RegisterEventHotKey(UInt32(kVK_Space), QUICK_MODS, EventHotKeyID(signature: 0x44535057, id: 1), GetApplicationEventTarget(), 0, &ref)   // "DSPW"
    if status != noErr { ref = nil; log("quick passwords: the shortcut is not available (\(status))") }
    return on && HotKey.installed
  }
  func unregister() { if let r = ref { UnregisterEventHotKey(r) }; ref = nil }
}

final class QuickPanel: NSPanel {
  var onCopy: (() -> Bool)?
  override var canBecomeKey: Bool { true }
  override func performKeyEquivalent(with e: NSEvent) -> Bool {
    if e.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command, e.charactersIgnoringModifiers == "c", onCopy?() == true { return true }
    return super.performKeyEquivalent(with: e)
  }
}

final class QuickPasswords: NSObject, NSTextFieldDelegate, NSTableViewDataSource, NSTableViewDelegate, NSWindowDelegate {
  struct Item { let id, title, sub: String }
  // Calls an async function of the screen with arguments (never as script text)
  var call: ((_ body: String, _ arguments: [String: Any], _ done: @escaping (Any?) -> Void) -> Void)!
  var onMissing: (() -> Void)?   // no vault yet, or the screen is not ready
  let panel = QuickPanel(contentRect: NSRect(x: 0, y: 0, width: 560, height: 380), styleMask: [.titled, .fullSizeContentView, .nonactivatingPanel], backing: .buffered, defer: true)
  private let search = NSTextField(), pass = NSSecureTextField(), message = NSTextField(labelWithString: ""), hint = NSTextField(labelWithString: "")
  private let table = NSTableView(), scroll = NSScrollView(), allow = NSButton(title: "", target: nil, action: nil)
  private var items: [Item] = [], shown: [Item] = [], text: [String: String] = [:]
  private var target: NSRunningApplication?
  var pinned = false                                      // tests: stay open when another window takes the focus
  private var busy = false, run = 0                        // run: answers for an earlier opening are ignored
  private var last: (id: String, at: Date)?                // the entry used a moment ago comes first (ID, then password)

  override init() {
    super.init()
    panel.titleVisibility = .hidden; panel.titlebarAppearsTransparent = true
    for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { panel.standardWindowButton(b)?.isHidden = true }
    panel.level = .floating; panel.hidesOnDeactivate = false; panel.canHide = false; panel.isReleasedWhenClosed = false
    panel.isMovableByWindowBackground = true
    panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
    panel.sharingType = .none   // not in screen sharing or recordings
    panel.delegate = self
    panel.onCopy = { [weak self] in self?.copyByKey() ?? false }

    let back = NSVisualEffectView(); back.material = .popover; back.state = .active
    panel.contentView = back
    for f in [search, pass as NSTextField] {
      f.font = .systemFont(ofSize: 20); f.isBordered = false; f.drawsBackground = false; f.focusRingType = .none; f.delegate = self
      f.cell?.usesSingleLineMode = true; f.cell?.isScrollable = true
    }
    message.textColor = .secondaryLabelColor; message.lineBreakMode = .byTruncatingTail
    hint.font = .systemFont(ofSize: 11); hint.textColor = .secondaryLabelColor
    hint.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    allow.bezelStyle = .inline; allow.controlSize = .small; allow.target = self; allow.action = #selector(askAccess)
    let column = NSTableColumn(identifier: .init("entry")); table.addTableColumn(column)
    table.headerView = nil; table.rowHeight = 44; table.backgroundColor = .clear; table.style = .inset; table.refusesFirstResponder = true
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    table.dataSource = self; table.delegate = self; table.target = self; table.doubleAction = #selector(clicked)
    scroll.documentView = table; scroll.drawsBackground = false; scroll.hasVerticalScroller = true; scroll.autohidesScrollers = true
    let line = NSBox(); line.boxType = .separator
    for v in [search, pass, line, message, scroll, hint, allow] as [NSView] { v.translatesAutoresizingMaskIntoConstraints = false; back.addSubview(v) }
    for f in [search, pass as NSTextField] {
      NSLayoutConstraint.activate([f.topAnchor.constraint(equalTo: back.topAnchor, constant: 16), f.leadingAnchor.constraint(equalTo: back.leadingAnchor, constant: 18), f.trailingAnchor.constraint(equalTo: back.trailingAnchor, constant: -18)])
    }
    NSLayoutConstraint.activate([
      line.topAnchor.constraint(equalTo: search.bottomAnchor, constant: 12), line.leadingAnchor.constraint(equalTo: back.leadingAnchor), line.trailingAnchor.constraint(equalTo: back.trailingAnchor),
      message.topAnchor.constraint(equalTo: line.bottomAnchor, constant: 16), message.leadingAnchor.constraint(equalTo: search.leadingAnchor), message.trailingAnchor.constraint(equalTo: search.trailingAnchor),
      scroll.topAnchor.constraint(equalTo: line.bottomAnchor, constant: 4), scroll.leadingAnchor.constraint(equalTo: back.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: back.trailingAnchor),
      scroll.bottomAnchor.constraint(equalTo: hint.topAnchor, constant: -8),
      hint.leadingAnchor.constraint(equalTo: search.leadingAnchor), hint.bottomAnchor.constraint(equalTo: back.bottomAnchor, constant: -12),
      allow.centerYAnchor.constraint(equalTo: hint.centerYAnchor), allow.trailingAnchor.constraint(equalTo: search.trailingAnchor), allow.leadingAnchor.constraint(greaterThanOrEqualTo: hint.trailingAnchor, constant: 8),
    ])
  }

  // ---- open and close ----
  func toggle() { if panel.isVisible { close() } else { show() } }
  func show() {
    target = NSWorkspace.shared.frontmostApplication
    request(nil)
  }
  func close() {
    run += 1; busy = false
    pass.stringValue = ""; search.stringValue = ""; items = []; shown = []; table.reloadData()
    panel.orderOut(nil)
  }
  func windowDidResignKey(_ n: Notification) { if !busy && !pinned { close() } }   // Touch ID takes the focus for a moment: stay open then

  private func request(_ passphrase: String?) {
    run += 1; busy = true
    let mine = run
    call("return window.DayShirubeHost && DayShirubeHost.quickOpen ? await DayShirubeHost.quickOpen(pass) : null", ["pass": passphrase ?? NSNull()]) { [weak self] r in
      guard let self, self.run == mine else { return }
      self.busy = false
      guard let d = r as? [String: Any], let state = d["state"] as? String, state != "none" else { self.close(); self.onMissing?(); return }
      self.text = d["text"] as? [String: String] ?? [:]
      self.items = (d["items"] as? [[String: Any]] ?? []).map { x in
        let s = { (k: String) in x[k] as? String ?? "" }
        return Item(id: s("id"), title: s("title"), sub: [s("user"), s("host")].filter { !$0.isEmpty }.joined(separator: " · "))
      }
      if let l = self.last, Date().timeIntervalSince(l.at) < 120, let i = self.items.firstIndex(where: { $0.id == l.id }) { self.items.insert(self.items.remove(at: i), at: 0) }
      self.present(open: state == "open", error: d["error"] as? String)
    }
  }
  private func present(open: Bool, error: String?) {
    pass.stringValue = ""
    search.isHidden = !open; scroll.isHidden = !open; pass.isHidden = open
    search.placeholderString = text["search"]; pass.placeholderString = text["pass"]
    allow.title = text["allow"] ?? ""; allow.isHidden = !open || canPaste
    hint.stringValue = open ? (text[mayPaste ? "fill" : "copy"] ?? "") : ""
    say(open ? "" : error ?? text["locked"] ?? "", bad: error != nil)
    if open { filter() }
    // A short window while it asks for the passphrase. The top edge stays in place.
    let top = panel.frame.maxY, height: CGFloat = open ? 380 : 104
    panel.setFrame(NSRect(x: panel.frame.minX, y: top - height, width: 560, height: height), display: true)
    if !panel.isVisible, let f = (NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main)?.visibleFrame {
      panel.setFrameOrigin(NSPoint(x: f.midX - panel.frame.width / 2, y: f.minY + f.height * 0.82 - height))
    }
    panel.makeKeyAndOrderFront(nil); panel.orderFrontRegardless()
    panel.makeFirstResponder(open ? search : pass)
  }
  private func say(_ s: String, bad: Bool = false) { message.stringValue = s; message.textColor = bad ? .systemRed : .secondaryLabelColor; message.isHidden = s.isEmpty }

  // ---- list ----
  private func filter() {
    let words = search.stringValue.split(whereSeparator: \.isWhitespace)
    shown = items.filter { x in words.allSatisfy { (x.title + "\n" + x.sub).localizedStandardContains($0) } }
    table.reloadData()
    say(shown.isEmpty ? text["none"] ?? "" : "")
    if !shown.isEmpty { select(0) }
  }
  private func select(_ i: Int) { table.selectRowIndexes([i], byExtendingSelection: false); table.scrollRowToVisible(i) }
  func numberOfRows(in t: NSTableView) -> Int { shown.count }
  func tableView(_ t: NSTableView, viewFor c: NSTableColumn?, row: Int) -> NSView? {
    let x = shown[row], title = NSTextField(labelWithString: x.title), sub = NSTextField(labelWithString: x.sub)
    title.font = .systemFont(ofSize: 14, weight: .medium); sub.font = .systemFont(ofSize: 11); sub.textColor = .secondaryLabelColor
    let stack = NSStackView(views: x.sub.isEmpty ? [title] : [title, sub]); stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 1
    for l in [title, sub] { l.lineBreakMode = .byTruncatingTail; l.setContentCompressionResistancePriority(.defaultLow, for: .horizontal) }
    let cell = NSTableCellView(); stack.translatesAutoresizingMaskIntoConstraints = false; cell.addSubview(stack)
    NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 4), stack.trailingAnchor.constraint(lessThanOrEqualTo: cell.trailingAnchor, constant: -4), stack.centerYAnchor.constraint(equalTo: cell.centerYAnchor)])
    return cell
  }
  func controlTextDidChange(_ n: Notification) { if (n.object as? NSTextField) === search { filter() } }
  func control(_ c: NSControl, textView: NSTextView, doCommandBy s: Selector) -> Bool {
    switch s {
    case #selector(NSResponder.cancelOperation(_:)): close()
    case #selector(NSResponder.insertNewline(_:)):
      if c === pass { if !busy && !pass.stringValue.isEmpty { request(pass.stringValue) } }
      else { use(NSApp.currentEvent?.modifierFlags.contains(.shift) == true ? "user" : "value", paste: true) }
    case #selector(NSResponder.moveDown(_:)) where c === search: if !shown.isEmpty { select(min(shown.count - 1, table.selectedRow + 1)) }
    case #selector(NSResponder.moveUp(_:)) where c === search: if !shown.isEmpty { select(max(0, table.selectedRow - 1)) }
    default: return false
    }
    return true
  }
  @objc private func clicked() { if table.clickedRow >= 0 { use("value", paste: true) } }
  private func copyByKey() -> Bool {
    guard !scroll.isHidden, search.currentEditor()?.selectedRange.length ?? 0 == 0 else { return false }   // selected search text: the usual copy
    use("value", paste: false); return true
  }

  // ---- use an entry ----
  private var canPaste: Bool { CGPreflightPostEventAccess() }
  // Never paste into DayShirube itself: the chat box would send it to the AI. Its Web panel has its own key button.
  private var mayPaste: Bool { canPaste && target.map { !($0.bundleIdentifier ?? "").hasPrefix("com.dayshirube.") && $0 != NSRunningApplication.current } ?? false }
  private func use(_ field: String, paste: Bool) {
    guard !busy, shown.indices.contains(table.selectedRow) else { return }
    let x = shown[table.selectedRow], mine = run
    call("return DayShirubeHost.quickGet(id, field)", ["id": x.id, "field": field]) { [weak self] r in
      guard let self, self.run == mine else { return }
      guard let value = r as? String else { self.request(nil); return }   // closed meanwhile: ask again
      if value.isEmpty { self.say(""); self.hint.stringValue = self.text["noId"] ?? ""; NSSound.beep(); return }
      self.last = (x.id, Date())
      // A line break would run a command in a terminal, so such values are only copied
      if paste, self.mayPaste, value.rangeOfCharacter(from: .newlines) == nil, let app = self.target { self.close(); self.paste(value, into: app); return }
      if field == "user" { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(value, forType: .string) } else { copySecret(value) }
      self.hint.stringValue = self.text[field == "user" ? "copiedId" : "copiedPw"] ?? ""; self.allow.isHidden = true
      let now = self.run
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { if self.run == now { self.close() } }
    }
  }
  // Put the value on the clipboard, send Cmd+V to the app in front, then bring the old clipboard back
  private func paste(_ value: String, into app: NSRunningApplication) {
    let board = NSPasteboard.general
    let before: [NSPasteboardItem] = board.types?.contains(CONCEALED) == true ? [] : (board.pasteboardItems ?? []).map { old in
      let copy = NSPasteboardItem(); for t in old.types { if let d = old.data(forType: t) { copy.setData(d, forType: t) } }; return copy
    }
    copySecret(value)
    let mine = board.changeCount
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
      guard NSWorkspace.shared.frontmostApplication == app, board.changeCount == mine else { return }   // another app came forward: leave it as a copy
      let source = CGEventSource(stateID: .privateState)   // ignores a Shift key that is still held
      for down in [true, false] {
        let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(kVK_ANSI_V), keyDown: down)
        e?.flags = .maskCommand; e?.post(tap: .cgSessionEventTap)
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
        guard board.changeCount == mine else { return }
        board.clearContents(); if !before.isEmpty { board.writeObjects(before) }
      }
    }
  }
  @objc private func askAccess() { close(); if !CGRequestPostEventAccess(), let u = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") { NSWorkspace.shared.open(u) } }

  // Image of the window for tests (it is left out of normal screenshots)
  func image() -> Data? {
    guard let v = panel.contentView, let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { return nil }
    v.cacheDisplay(in: v.bounds, to: rep); return rep.representation(using: .png, properties: [:])
  }
}

// ---- 窓 ----
final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
  var window: NSWindow!
  var web: WKWebView!
  private var titleBarHeight: CGFloat = 0
  var status: NSTextField!
  var spinner: NSProgressIndicator!
  var cover: WKWebView?   // the startup mark (app/startup.html), over the window until the first screen is ready
  var core: Core?
  var port: Int?
  var snapshotPath: String?
  var wantFeatures = false
  var directURL: URL?
  var observers: [NSKeyValueObservation] = []
  var downloads: [ObjectIdentifier: URL] = [:]
  var panels: [String: Panel] = [:]
  var shown: Panel?
  var demoWeb: URL?
  var ledger = false   // the password ledger is in use: new logins go there instead of the keychain
  let quick = QuickPasswords(), quickKey = HotKey()
  var demoQuick = false
  var lastFill: (host: String, user: String, pw: String)?   // filled from the ledger: do not offer to save it again

  func applicationDidFinishLaunching(_ n: Notification) {
    let cfg = WKWebViewConfiguration()
    cfg.userContentController.add(self, name: "dsWeb")   // 右パネルの Web の位置・操作（画面 → アプリ）
    web = WKWebView(frame: .zero, configuration: cfg)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.setValue(false, forKey: "drawsBackground")
    if ProcessInfo.processInfo.environment["DAYSHIRUBE_APP_INSPECT"] != nil, #available(macOS 13.3, *) { web.isInspectable = true }
    let z = UserDefaults.standard.double(forKey: ZOOM_KEY); if z >= 0.5 && z <= 3 { web.pageZoom = z }
    observers.append(web.observe(\.title) { [weak self] w, _ in self?.window.title = (w.title?.isEmpty == false ? w.title! : "DayShirube") })

    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = APP_NAME
    if IS_DEV { window.subtitle = "Dev" }   // the page title replaces the window title, so keep the mark beside it
    window.minSize = NSSize(width: 480, height: 400)
    window.delegate = self
    window.isReleasedWhenClosed = false
    let root = NSView(frame: window.contentRect(forFrameRect: window.frame))
    web.frame = root.bounds; web.autoresizingMask = [.width, .height]; web.isHidden = true
    root.addSubview(web)
    status = NSTextField(labelWithString: "DayShirube を起動しています…")
    status.font = .systemFont(ofSize: 15); status.textColor = .secondaryLabelColor
    spinner = NSProgressIndicator(); spinner.style = .spinning; spinner.controlSize = .regular; spinner.startAnimation(nil)
    showCover(in: root)
    for v in [status!, spinner!] as [NSView] { v.translatesAutoresizingMaskIntoConstraints = false; root.addSubview(v) }
    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: root.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: root.centerYAnchor, constant: -14),
      status.centerXAnchor.constraint(equalTo: root.centerXAnchor), status.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 12),
    ])
    window.contentView = root
    titleBarHeight = window.frame.height - root.bounds.height
    // 画面（メニューバーと Dock を除いた部分）に収める。前回の大きさがあれば、それを使う
    if let vf = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame { window.setFrame(vf.insetBy(dx: 12, dy: 8), display: false) }
    window.setFrameAutosaveName("DayShirubeMain")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    quick.call = { [weak self] body, arguments, done in
      guard let self else { return done(nil) }
      self.web.callAsyncJavaScript(body, arguments: arguments, in: nil, in: .page) { r in
        if case .success(let v) = r { done(v) } else { done(nil) }
      }
    }
    quick.onMissing = { [weak self] in   // no vault yet: show the app instead
      NSApp.activate(ignoringOtherApps: true); self?.window.makeKeyAndOrderFront(nil)
    }
    #if CHROME_DEV
    if IS_DEV && directURL == nil {
      ChromeBridge.listenForChrome { [weak self] request, finish in
        guard let self, (request["mode"] as? String == "browse" || self.ledger), let url = self.web.url, url.scheme == "http",
              ["localhost", "127.0.0.1"].contains(url.host ?? ""), url.port == 8771 else {
          finish(["status": "locked"]); return
        }
        let browsing = request["mode"] as? String == "browse"
        if !browsing && request["receipt"] == nil {
          NSApp.activate(ignoringOtherApps: true)
          self.window.makeKeyAndOrderFront(nil)
        }
        let script = browsing ? "return window.DayShirubeHost.chromeBrowse(request)" : "return await window.DayShirubeHost.chromePassword(request)"
        self.web.callAsyncJavaScript(script,
          arguments: ["request": request], in: nil, in: .page) { result in
            if case .success(let value) = result, let reply = value as? [String: Any] { finish(reply) }
            else { finish(["status": "cancel"]) }
        }
      }
    }
    #endif
    buildMenu()
    // Forward browser shortcuts even when a site's own Web view has focus.
    NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self = self, event.window === self.window, self.window.attachedSheet == nil,
            self.web.url?.fragment == "/browser", self.shown?.id.hasPrefix("wb") != false else { return event }
      let flags = event.modifierFlags.intersection([.command, .control, .option, .shift])
      let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
      let command: String
      if flags == .command, ["t","w","l","d","r","[","]","1","2","3","4","5","6","7","8","9"].contains(key) {
        command = key
      } else if flags == [.command,.shift], ["t","b"].contains(key) {
        command = "shift+" + key
      } else if event.keyCode == 48, flags == .control || flags == [.control,.shift] {
        command = flags.contains(.shift) ? "shift+tab" : "tab"
      } else { return event }
      if command == "l" || command == "t" { self.window.makeFirstResponder(self.web) }
      self.web.evaluateJavaScript("window.DayShirubeHost?.browserKey?.('\(command)')") { [weak self] result, error in
        guard error == nil, result == nil else { return }
        if command == "r" { self?.web.reload() }
      }
      return nil
    }
    DistributedNotificationCenter.default().addObserver(self, selector: #selector(openFromNotification(_:)), name: OPEN_NOTE, object: nil)
    DistributedNotificationCenter.default().addObserver(self, selector: #selector(lockVault), name: Notification.Name("com.apple.screenIsLocked"), object: nil)
    NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(lockVault), name: NSWorkspace.willSleepNotification, object: nil)
    NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(lockVault), name: NSWorkspace.sessionDidResignActiveNotification, object: nil)

    if let u = directURL { open(u); return }
    core = Core(extra: forwardedArgs())
    core!.start { [weak self] r in
      DispatchQueue.main.async {
        switch r {
        case .success(let u): self?.open(u)
        case .failure(.message(let m)): self?.fail(m)
        }
      }
    }
  }

  // The page follows the theme chosen in the app, which is only known from the last run.
  func showCover(in root: NSView) {
    let page = URL(fileURLWithPath: (Bundle.main.resourcePath ?? "") + "/bridge/app/startup.html")
    guard snapshotPath == nil, !wantFeatures, FileManager.default.fileExists(atPath: page.path),
          var parts = URLComponents(url: page, resolvingAgainstBaseURL: false) else { return }   // without the page: the plain spinner
    parts.queryItems = [URLQueryItem(name: "theme", value: UserDefaults.standard.string(forKey: THEME_KEY) ?? "")]
    guard let url = parts.url else { return }
    let view = WKWebView(frame: root.bounds)
    view.autoresizingMask = [.width, .height]
    view.setValue(false, forKey: "drawsBackground")
    view.loadFileURL(url, allowingReadAccessTo: page.deletingLastPathComponent())
    root.addSubview(view)
    cover = view
    status.isHidden = true; spinner.isHidden = true
  }
  func liftCover(fade: Bool = true) {
    guard let view = cover else { return }
    cover = nil
    if !fade || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { view.removeFromSuperview(); return }
    NSAnimationContext.runAnimationGroup({ $0.duration = 0.35; view.animator().alphaValue = 0 }, completionHandler: { view.removeFromSuperview() })
  }
  func applicationDidResignActive(_ n: Notification) {
    guard let url = web.url, isLocal(url, port: port) else { return }
    web.evaluateJavaScript("document.documentElement.dataset.theme || ''") { theme, _ in
      if let theme = theme as? String { UserDefaults.standard.set(theme, forKey: THEME_KEY) }
    }
  }

  func forwardedArgs() -> [String] {
    var out: [String] = [], a = Array(CommandLine.arguments.dropFirst()), i = 0
    while i < a.count {
      if ["--workspace", "--port"].contains(a[i]), i + 1 < a.count { out += [a[i], a[i + 1]]; i += 2 } else { i += 1 }
    }
    return out
  }

  func open(_ u: URL) {
    port = u.port
    log("開く: \(u.absoluteString)")
    web.load(URLRequest(url: u))
  }

  // A clicked OS notification: show its page in this window. Only DayShirube's own screen; anything else goes to the browser.
  @objc func openFromNotification(_ n: Notification) {
    guard let s = n.object as? String, let u = URL(string: s), ["http", "https"].contains(u.scheme ?? "") else { return }
    if IS_DEV && !isLocal(u, port: port) { return }   // a click meant for the everyday app
    guard port != nil, isLocal(u, port: port) else { NSWorkspace.shared.open(u); return }
    log("open from notification: \(u.absoluteString)")
    web.load(URLRequest(url: u))
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  func fail(_ m: String) {
    log("失敗: \(m)")
    if snapshotPath != nil || wantFeatures { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }
    let a = NSAlert(); a.alertStyle = .critical; a.messageText = "DayShirube を開けませんでした"; a.informativeText = m
    a.addButton(withTitle: "閉じる")
    let python = m.contains("Python 3.10"), previous = python ? nil : updater("previous").output
    if python { a.addButton(withTitle: "Python のページを開く") }
    if let previous {
      a.informativeText += "\n\n更新のあとから開けないときは、前の版（\(previous)）に戻せます。データはそのままです。"
      a.addButton(withTitle: "前の版に戻す")
    }
    if a.runModal() == .alertSecondButtonReturn {
      if previous != nil { goBack(); return }
      NSWorkspace.shared.open(PYTHON_PAGE)
    }
    NSApp.terminate(nil)
  }

  // The version kept by the last update (tools/mac_update.py of this app, which needs no running server)
  func updater(_ command: String) -> (output: String?, error: String) {
    guard !IS_DEV, let core, let py = try? core.python(), let res = Bundle.main.resourcePath else { return (nil, "") }
    let p = Process(), out = Pipe(), err = Pipe()
    p.executableURL = URL(fileURLWithPath: py)
    p.arguments = ["\(res)/bridge/tools/mac_update.py", command, Bundle.main.bundlePath]
    var env = ProcessInfo.processInfo.environment
    env["PYTHONDONTWRITEBYTECODE"] = "1"   // writing inside the app would break its signature
    p.environment = env
    p.standardOutput = out; p.standardError = err
    guard (try? p.run()) != nil else { return (nil, "") }
    let text = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    let problem = String(decoding: err.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    p.waitUntilExit()
    return (p.terminationStatus == 0 && !text.isEmpty ? text : nil, problem)
  }

  func goBack() {
    liftCover(fade: false)
    web.isHidden = true; status.isHidden = false; status.stringValue = "前の版に戻しています…"
    spinner.isHidden = false; spinner.startAnimation(nil)
    DispatchQueue.global().async {
      let r = self.updater("restore")
      DispatchQueue.main.async {
        guard let version = r.output else {
          log("restore failed: \(r.error)")
          let a = NSAlert(); a.alertStyle = .critical; a.messageText = "前の版に戻せませんでした"
          a.informativeText = "公式サイトからアプリを入れ直してください。データはそのまま残ります。（ログ: \(LOG_PATH)）"
          a.runModal(); NSApp.terminate(nil); return
        }
        log("restored \(version)")
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/open"); p.arguments = ["-n", Bundle.main.bundlePath]
        try? p.run(); p.waitUntilExit()
        NSApp.terminate(nil)
      }
    }
  }

  // 読み込めたら、画面を出す。試験用の引数があれば、少し待って処理する
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    web.isHidden = false; status.isHidden = true; spinner.isHidden = true; spinner.stopAnimation(nil)
    if w === web { liftCover(); syncFullScreenInset() }
    if wantFeatures { DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.printFeatures() } }
    if demoQuick, w === web { demoQuick = false; DispatchQueue.main.asyncAfter(deadline: .now() + 4) { self.runDemoQuick() }; return }
    if let u = demoWeb, w === web { demoWeb = nil; DispatchQueue.main.asyncAfter(deadline: .now() + 4) { self.runDemoWeb(u) }; return }
    if let path = snapshotPath {
      DispatchQueue.main.asyncAfter(deadline: .now() + 6) {
        self.web.takeSnapshot(with: nil) { img, _ in
          if let img, let t = img.tiffRepresentation, let rep = NSBitmapImageRep(data: t), let png = rep.representation(using: .png, properties: [:]) {
            try? png.write(to: URL(fileURLWithPath: path)); log("画像: \(path)")
          }
          NSApp.terminate(nil)
        }
      }
    }
  }
  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { fail("画面を読み込めませんでした: \(e.localizedDescription)") }

  func printFeatures() {
    let js = """
    JSON.stringify({
      speechRecognition: typeof (window.SpeechRecognition || window.webkitSpeechRecognition),
      getUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      mediaRecorder: typeof MediaRecorder,
      clipboardWrite: !!(navigator.clipboard && navigator.clipboard.writeText),
      clipboardRead: !!(navigator.clipboard && navigator.clipboard.readText),
      notification: typeof Notification,
      serviceWorker: 'serviceWorker' in navigator,
      secureContext: isSecureContext,
      showSaveFilePicker: typeof window.showSaveFilePicker,
      webauthn: typeof window.PublicKeyCredential,
      localStorage: (() => { try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return true; } catch (e) { return false; } })(),
      userAgent: navigator.userAgent
    })
    """
    web.evaluateJavaScript(js) { r, e in
      print((r as? String) ?? "error: \(String(describing: e))")
      NSApp.terminate(nil)
    }
  }

  // ---- 移動: DayShirube 自身と、その中の枠だけ。ほかは普段のブラウザ ----
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, preferences: WKWebpagePreferences, decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
    if a.shouldPerformDownload { return decisionHandler(.download, preferences) }
    guard let u = a.request.url else { return decisionHandler(.cancel, preferences) }
    let subframe = a.targetFrame.map { !$0.isMainFrame } ?? false   // 画面の中の枠（埋め込める Web・並べた画面）はそのまま
    if isLocal(u, port: port) || subframe || ["about", "blob", "data"].contains(u.scheme ?? "") { return decisionHandler(.allow, preferences) }
    if ["http", "https", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) }
    decisionHandler(.cancel, preferences)
  }
  func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    let http = r.response as? HTTPURLResponse
    let attachment = (http?.value(forHTTPHeaderField: "Content-Disposition") ?? "").lowercased().hasPrefix("attachment")
    decisionHandler(r.isForMainFrame && (attachment || !r.canShowMIMEType) ? .download : .allow)
  }
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
    if let u = a.request.url, ["http", "https", "mailto"].contains(u.scheme ?? "") {
      if isLocal(u, port: port) { w.load(a.request) } else { NSWorkspace.shared.open(u) }
    }
    return nil
  }

  // ---- ダウンロード（a[download]・blob・添付のファイル）: ~/Downloads に保存して Finder で示す ----
  func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler: @escaping (URL?) -> Void) {
    let dest = uniqueDownload(name)
    downloads[ObjectIdentifier(d)] = dest
    completionHandler(dest)
  }
  func downloadDidFinish(_ d: WKDownload) {
    if let u = downloads.removeValue(forKey: ObjectIdentifier(d)) { NSWorkspace.shared.activateFileViewerSelecting([u]) }
  }
  func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
    downloads.removeValue(forKey: ObjectIdentifier(d))
    let a = NSAlert(); a.messageText = "ダウンロードできませんでした"; a.informativeText = e.localizedDescription; a.runModal()
  }

  // ---- 画面の中の JavaScript の確認・ファイル選択・マイク ----
  func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let a = NSAlert(); a.messageText = m; a.runModal(); completionHandler()
  }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "キャンセル")
    completionHandler(a.runModal() == .alertFirstButtonReturn)
  }
  func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText: String?, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    let a = NSAlert(); a.messageText = p; a.addButton(withTitle: "OK"); a.addButton(withTitle: "キャンセル")
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24)); field.stringValue = defaultText ?? ""; a.accessoryView = field
    completionHandler(a.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
  }
  func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.canChooseDirectories = p.allowsDirectories
    completionHandler(o.runModal() == .OK ? o.urls : nil)
  }
  // マイク・カメラは、DayShirube 自身の画面だけに許す（録音・音声入力。macOS 自身の許可の確認も出る）
  @available(macOS 12.0, *)
  func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(["localhost", "127.0.0.1"].contains(o.host) && o.port == (port ?? 0) ? .grant : .deny)
  }

  // ---- 右パネルの Web（画面からの知らせ） ----
  // DayShirube 自身（起動した localhost の同じポート）のいちばん上の枠からだけ受ける
  func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
    let o = m.frameInfo.securityOrigin
    guard m.frameInfo.isMainFrame, ["localhost", "127.0.0.1"].contains(o.host), o.port == (port ?? 0),
          let b = m.body as? [String: Any], let op = b["op"] as? String else { return }
    let id = b["id"] as? String ?? ""
    switch op {
    case "webAssist":
      guard let key = b["key"] as? String else { return }
      func reply(_ result: [String: Any]) {
        callHost("webAssistResult", ["key": key, "result": result])
      }
      let background = b["background"] as? Bool ?? false
      if background, let p = panels[id] { placeBehind(p) }
      guard let p = panels[id], background || (p === shown && p.view.window?.isVisible == true && !p.view.isHiddenOrHasHiddenAncestor), !p.view.isLoading,
            let url = p.view.url, url.scheme == "https", url.user == nil, url.password == nil,
            let host = url.host, url.port == nil || url.port == 443, b["origin"] as? String == "https://" + host else {
        reply(["error": "The approved site must be loaded and visible. Check the tab and login."])
        return
      }
      p.view.callAsyncJavaScript(WEB_ASSIST_JS, arguments: ["request": b], in: nil,
                                 in: WEB_ASSIST_WORLD) { [weak self] result in
        guard let self, self.panels[id] === p, background || self.shown === p, p.view.url == url, case .success(let payload) = result,
              let answer = payload as? [String: Any] else {
          reply(["error": "Page changed or did not respond. Check the tab before retrying."])
          return
        }
        reply(answer)
      }
    #if CHROME_DEV
    case "chromeOpen":
      guard let key = b["key"] as? String else { return }
      guard IS_DEV, directURL == nil, o.port == 8771,
            let url = URL(string: b["url"] as? String ?? ""), url.scheme == "https",
            url.host?.isEmpty == false, url.user == nil, url.password == nil,
            url.port == nil, url.query == nil, url.fragment == nil,
            let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome") else {
        callHost("webAssistResult", ["key":key, "result":["opened":false]]); return
      }
      NSWorkspace.shared.open([url], withApplicationAt:chrome, configuration:NSWorkspace.OpenConfiguration()) { [weak self] app, error in
        DispatchQueue.main.async { self?.callHost("webAssistResult", ["key":key, "result":["opened":app != nil && error == nil]]) }
      }
    #endif
    case "chromeBrowseInfo":
      #if CHROME_DEV
      if let key = b["key"] as? String {
        callHost("webAssistResult", ["key": key, "result": ["browse": IS_DEV && directURL == nil && o.port == 8771]])
      }
      #endif
    case "webAssistInfo":   // the screen asks whether this app can work on a page that is not on screen
      if let key = b["key"] as? String { callHost("webAssistResult", ["key": key, "result": ["background": true]]) }
    case "webAssistLoad":   // open a page for the AI without showing it
      guard let url = URL(string: b["url"] as? String ?? ""), url.scheme == "https", url.user == nil, url.password == nil else { return }
      let p = panels[id] ?? makePanel(id)
      placeBehind(p)
      log("右パネル \(id) で裏で開く: \(url.host ?? "")")
      p.view.load(URLRequest(url: url))
    case "browserLoad":
      // Load the other explicitly opened work-set tabs without bringing them to the front.
      guard id.hasPrefix("wb"), let url = URL(string: b["url"] as? String ?? ""),
            ["http", "https"].contains(url.scheme ?? ""), url.user == nil, url.password == nil else { return }
      let p = panels[id] ?? makePanel(id)
      p.view.load(URLRequest(url: url))
    case "show":
      guard let url = URL(string: b["url"] as? String ?? ""), ["http", "https"].contains(url.scheme ?? ""),
            let r = b["rect"] as? [String: Double], let x = r["x"], let y = r["y"], let w = r["w"], let h = r["h"] else { return }
      let p = panels[id] ?? makePanel(id)
      if shown !== p { shown?.view.removeFromSuperview(); web.superview?.addSubview(p.view, positioned: .above, relativeTo: web); shown = p }
      p.behind = false; p.rest?.cancel(); p.view.alphaValue = 1
      let z = web.pageZoom, hh = web.bounds.height   // 画面の位置は拡大前の大きさで届くので、拡大率を掛ける
      p.view.frame = NSRect(x: web.frame.minX + x * z, y: web.frame.minY + hh - (y + h) * z, width: w * z, height: h * z)
      p.view.wantsLayer = true
      p.view.layer?.cornerRadius = (r["radius"] ?? 0) * z
      // Round only the bottom corners (the top joins the toolbar). WKWebView is flipped, so its bottom is maxY.
      p.view.layer?.maskedCorners = p.view.isFlipped ? [.layerMinXMaxYCorner, .layerMaxXMaxYCorner] : [.layerMinXMinYCorner, .layerMaxXMinYCorner]
      p.view.layer?.masksToBounds = true
      if (b["nav"] as? Bool ?? false) || p.view.url == nil {
        log("右パネル \(id) で開く: \(url.host ?? "")")
        p.view.load(URLRequest(url: url))
      }
    case "find":
      guard let p = panels[id] else { return }
      let q = b["q"] as? String ?? ""
      if q.isEmpty { p.view.evaluateJavaScript("getSelection().removeAllRanges()"); return }
      let c = WKFindConfiguration(); c.backwards = b["back"] as? Bool ?? false; c.wraps = true; c.caseSensitive = false
      p.view.find(q, configuration: c) { [weak self] r in self?.web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webFound({id:\(String(reflecting: id)),found:\(r.matchFound)})") }
    case "extract":
      let mode = String(reflecting: b["mode"] as? String ?? "")   // a quoted string for the script ("" = give to the AI)
      panels[id]?.extract { [weak self] json in self?.web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webExtract(\(json), \(mode))") }
    case "hide": shown?.view.removeFromSuperview(); shown = nil
    case "back": panels[id]?.view.goBack()
    case "forward": panels[id]?.view.goForward()
    case "reload": panels[id]?.view.reload()
    case "sites":   // the sites that keep data (cookies, storage) in the panel's store
      panelStore().fetchDataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes()) { [weak self] recs in
        let list = recs.filter { !panelOwn($0.displayName) }.map { r -> [String: Any] in
          ["host": r.displayName, "cookies": r.dataTypes.contains(WKWebsiteDataTypeCookies),
           "storage": !r.dataTypes.isDisjoint(with: [WKWebsiteDataTypeLocalStorage, WKWebsiteDataTypeIndexedDBDatabases, WKWebsiteDataTypeSessionStorage, WKWebsiteDataTypeWebSQLDatabases]),
           "cache": !r.dataTypes.isDisjoint(with: [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeFetchCache, WKWebsiteDataTypeOfflineWebApplicationCache])]
        }
        if let d = try? JSONSerialization.data(withJSONObject: list), let js = String(data: d, encoding: .utf8) {
          self?.web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webSites && DayShirubeHost.webSites(\(js))")
        }
      }
    case "forgetSites":   // delete the data of the given sites (or all of them); DayShirube's own screen is never touched
      let hosts = Set((b["hosts"] as? [String]) ?? []), all = b["all"] as? Bool ?? false
      let store = panelStore(), types = WKWebsiteDataStore.allWebsiteDataTypes()
      store.fetchDataRecords(ofTypes: types) { [weak self] recs in
        let gone = recs.filter { !panelOwn($0.displayName) && (all || hosts.contains($0.displayName)) }
        log("右パネルのサイトのデータを削除: \(gone.count) 件")
        store.removeData(ofTypes: types, for: gone) {
          self?.panels.values.forEach { $0.view.reload() }
          self?.web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webSitesGone && DayShirubeHost.webSitesGone(\(gone.count))")
        }
      }
    case "fillPassword":   // the key button: fill the saved password for this page's site
      guard let p = panels[id], let u = p.view.url, u.scheme == "https", let host = u.host else { callHost("webPwNone", ""); return }
      if let a = p.armed, a.host == host, Date() < a.until { p.armed = nil; p.fill(host: host, user: a.user, pw: a.pw); return }   // second step, already confirmed
      let accounts = Vault.list(host).map(\.account)
      if accounts.isEmpty { callHost("webPwNone", host); return }
      // On the password page of a two-step login, use the account typed on the first page
      let typed = p.userFor(host).flatMap { u in accounts.first { $0.caseInsensitiveCompare(u) == .orderedSame } }
      guard let account = typed ?? chooseAccount(host, accounts) else { return }
      LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "\(host) のパスワードを入力する") { ok, _ in
        DispatchQueue.main.async {
          guard ok, let pw = Vault.password(host, account) else { return }
          p.fill(host: host, user: account, pw: pw)
        }
      }
    #if CHROME_DEV
    case "vaultOpenChrome":
      guard IS_DEV, directURL == nil, ledger, o.port == 8771,
            let url = URL(string: b["url"] as? String ?? ""), url.scheme == "https",
            url.host?.isEmpty == false, url.user == nil, url.password == nil,
            let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome") else {
        callHost("vaultChromeOpened", ["ok": false]); return
      }
      NSWorkspace.shared.open([url], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration()) { [weak self] app, error in
        DispatchQueue.main.async { self?.callHost("vaultChromeOpened", ["ok": app != nil && error == nil]) }
      }
    #endif
    case "vaultState":
      #if CHROME_DEV
      let chrome = IS_DEV && directURL == nil && o.port == 8771 && NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome") != nil
      #else
      let chrome = false
      #endif
      let vault = b["vault"] as? String ?? ""
      callHost("vaultState", ["chrome": chrome, "touch": TouchVault.available(), "enrolled": TouchVault.stored(vault) != nil,
                              "quickKey": QUICK_LABEL, "quickOn": !UserDefaults.standard.bool(forKey: QUICK_OFF_KEY)] as [String: Any])
    case "vaultEnroll":
      let ok = TouchVault.enroll(b["vault"] as? String ?? "", Data(base64Encoded: b["key"] as? String ?? "") ?? Data())
      callHost("vaultEnrolled", ["ok": ok])
    case "vaultForget": TouchVault.forget(b["vault"] as? String ?? "")
    case "vaultOpen":
      TouchVault.open(b["vault"] as? String ?? "", b["reason"] as? String ?? "パスワードの保管庫を開く") { [weak self] raw, gone in
        self?.callHost("vaultKey", ["key": raw?.base64EncodedString() ?? "", "gone": gone] as [String: Any])
      }
    case "vaultLedger":
      ledger = b["on"] as? Bool ?? false
      if ledger && !UserDefaults.standard.bool(forKey: QUICK_OFF_KEY) { _ = startQuick() } else { quickKey.unregister() }
    case "vaultQuick":   // turn the shortcut on or off
      let on = b["on"] as? Bool ?? false
      let works = on && startQuick()
      if !works { quickKey.unregister() }
      UserDefaults.standard.set(!works, forKey: QUICK_OFF_KEY)
      callHost("vaultQuick", ["on": works])
    case "copySecret": if let text = b["text"] as? String { copySecret(text) }
    case "pageHost":   // the site shown in this tab, told by the app itself (https only)
      guard let p = panels[id], let u = p.view.url, u.scheme == "https", let host = u.host else { callHost("webPwHost", [:] as [String: Any]); return }
      if let token = b["token"] as? String {
        guard token == p.creation["token"] as? String else { callHost("webPwHost", [:] as [String: Any]); return }
        callHost("webPwHost", ["host": host, "user": p.userFor(host) ?? "", "token": token])
        return
      }
      if let a = p.armed, a.host == host, Date() < a.until {    // second step of a login already confirmed
        p.armed = nil; p.fill(host: host, user: a.user, pw: a.pw)
        callHost("webPwHost", ["done": true]); return
      }
      callHost("webPwHost", ["host": host, "user": p.userFor(host) ?? ""])
    case "fillNewPassword":
      guard ledger, let p = panels[id], let u = p.view.url, u.scheme == "https",
            let host = b["host"] as? String, u.host == host, !neverSave().contains(host),
            let token = b["token"] as? String, token == p.creation["token"] as? String,
            let pw = b["pw"] as? String, let user = b["user"] as? String else {
        callHost("webPwCreated", ["ok": false]); return
      }
      p.view.callAsyncJavaScript("return globalThis.dsFillNew(ticket, value, user)",
        arguments: ["ticket": token, "value": pw, "user": user], in: nil, in: .defaultClient) { [weak self] result in
          if case .success(let v) = result, v as? Bool == true { self?.callHost("webPwCreated", ["ok": true]) }
          else { self?.callHost("webPwCreated", ["ok": false]) }
      }
    case "fillWith":   // from the ledger. fill() checks again that the tab still shows this site
      guard let p = panels[id], let host = b["host"] as? String, let user = b["user"] as? String, let pw = b["pw"] as? String else { return }
      lastFill = (host, user, pw)
      p.fill(host: host, user: user, pw: pw)
    case "takePasswords":   // move the keychain logins into the ledger
      let items = Vault.list()
      if items.isEmpty { callHost("webPwTake", ["items": [Any]()]); return }
      LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "保存したログインをパスワードの保管庫へ移す") { ok, _ in
        DispatchQueue.main.async {
          let out = ok ? items.compactMap { x in Vault.password(x.host, x.account).map { ["host": x.host, "user": x.account, "pw": $0] } } : nil
          self.callHost("webPwTake", out.map { ["items": $0] } ?? [:])
        }
      }
    case "passwords": sendPasswords()
    case "forgetPassword":
      if let host = b["host"] as? String, let account = b["account"] as? String { Vault.remove(host, account); log("右パネル: 保存したパスワードを削除") }
      sendPasswords()
    case "allowSave":   // undo "never save for this site"
      if let host = b["host"] as? String { UserDefaults.standard.set(neverSave().filter { $0 != host }, forKey: NEVER_SAVE_KEY) }
      sendPasswords()
    case "openPasswords": openPasswordsApp()
    case "sync":   // 開いているタブの一覧。閉じたタブのページは捨てる
      let keep = Set((b["ids"] as? [String]) ?? [])
      for (k, p) in panels where !keep.contains(k) {
        if shown === p { p.view.removeFromSuperview(); shown = nil }
        p.view.stopLoading(); panels.removeValue(forKey: k)
      }
    default: break
    }
  }

  // Call window.DayShirubeHost.<name>(<value as JSON>) on DayShirube's screen
  func callHost(_ name: String, _ value: Any) {
    guard let d = try? JSONSerialization.data(withJSONObject: [value], options: [.fragmentsAllowed]), let s = String(data: d, encoding: .utf8) else { return }
    web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.\(name) && DayShirubeHost.\(name)(\(s)[0])")
  }
  func neverSave() -> [String] { UserDefaults.standard.stringArray(forKey: NEVER_SAVE_KEY) ?? [] }
  // The list for the screen: sites and user names only, never the passwords
  func sendPasswords() {
    callHost("webPasswords", ["items": Vault.list().map { ["host": $0.host, "account": $0.account] }, "never": neverSave()] as [String: Any])
  }
  func chooseAccount(_ host: String, _ accounts: [String]) -> String? {
    if accounts.count == 1 { return accounts[0] }
    let a = NSAlert(); a.messageText = "\(host) で使うアカウント"
    let pop = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 260, height: 26)); pop.addItems(withTitles: accounts.map { $0.isEmpty ? "（ユーザー名なし）" : $0 })
    a.accessoryView = pop; a.addButton(withTitle: "入力"); a.addButton(withTitle: "キャンセル")
    return a.runModal() == .alertFirstButtonReturn ? accounts[pop.indexOfSelectedItem] : nil
  }
  // A login form was sent: ask whether to keep the password in the keychain
  func offerSave(_ host: String, _ user: String, _ pw: String) {
    if neverSave().contains(host) { return }
    if ledger { offerLedger(host, user, pw); return }
    let had = Vault.list(host).contains { $0.account == user }
    if had && Vault.password(host, user) == pw { return }
    log("右パネル: パスワードの保存を確認 \(host)\(user.isEmpty ? "（ユーザー名なし）" : "")")
    let a = NSAlert()
    a.messageText = had ? "\(host) の保存したパスワードを更新しますか？" : "\(host) のパスワードを保存しますか？"
    a.informativeText = (user.isEmpty ? "" : "ユーザー名: \(user)\n") + "Mac のキーチェーンに保存します。入力するときは Touch ID か Mac のパスワードで確かめます。AI やバックアップには渡しません。"
    a.addButton(withTitle: had ? "更新" : "保存"); a.addButton(withTitle: "今はしない"); a.addButton(withTitle: "このサイトでは保存しない")
    switch a.runModal() {
    case .alertFirstButtonReturn:
      if Vault.save(host, user, pw) { callHost("webPwSaved", host) } else { log("右パネル: パスワードを保存できませんでした") }
    case .alertThirdButtonReturn: UserDefaults.standard.set(neverSave() + [host], forKey: NEVER_SAVE_KEY)
    default: break
    }
  }
  // The same question when the password ledger is in use. The screen tells whether it already has this login.
  func offerLedger(_ host: String, _ user: String, _ pw: String) {
    if let f = lastFill, f.host == host, f.pw == pw { return }
    let login = ["host": host, "user": user, "pw": pw]
    guard let d = try? JSONSerialization.data(withJSONObject: login), let s = String(data: d, encoding: .utf8) else { return }
    web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webPwKnown ? DayShirubeHost.webPwKnown(\(s)) : 'new'") { [weak self] r, _ in
      guard let self, let state = r as? String, state != "same" else { return }
      let a = NSAlert(), had = state == "update"
      a.messageText = had ? "\(host) の保存したパスワードを更新しますか？" : "\(host) のパスワードを保存しますか？"
      a.informativeText = (user.isEmpty ? "" : "ユーザー名: \(user)\n") + "DayShirube の「パスワード」に暗号化して保存します。AI やバックアップには渡しません。"
      a.addButton(withTitle: had ? "更新" : "保存"); a.addButton(withTitle: "今はしない"); a.addButton(withTitle: "このサイトでは保存しない")
      switch a.runModal() {
      case .alertFirstButtonReturn: self.callHost("webPwSave", login)
      case .alertThirdButtonReturn: UserDefaults.standard.set(self.neverSave() + [host], forKey: NEVER_SAVE_KEY)
      default: break
      }
    }
  }
  func startQuick() -> Bool { quickKey.register { [weak self] in self?.quick.toggle() } }
  @objc func showQuick(_ s: Any?) { quick.show() }
  // Another page (or the same one again) is loading: it tells again whether the ledger is in use
  func webView(_ w: WKWebView, didCommit n: WKNavigation!) {
    guard w === web else { return }
    ledger = false; quick.close(); quickKey.unregister()
  }
  func runDemoQuick() {
    web.callAsyncJavaScript(ProcessInfo.processInfo.environment["DAYSHIRUBE_DEMO_JS"] ?? "", arguments: [:], in: nil, in: .page) { r in
      if case .failure(let e) = r { log("[demo-quick] js: \(e)") }
      log("[demo-quick] shortcut: \(self.quickKey.on) ledger: \(self.ledger)")
      self.quick.pinned = true; self.quick.show()
      DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
        log("[demo-quick] visible: \(self.quick.panel.isVisible)")
        if let path = self.snapshotPath, let png = self.quick.image() { try? png.write(to: URL(fileURLWithPath: path)) }
        NSApp.terminate(nil)
      }
    }
  }
  @objc func lockVault() {
    quick.close()
    lastFill = nil
    panels.values.forEach { $0.armed = nil }
    callHost("vaultLock", "")
  }
  // Plan A: the Mac's Passwords app (macOS 15+), or the Passwords pane of System Settings on older macOS
  func openPasswordsApp() {
    if let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Passwords") {
      NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration()); return
    }
    if let u = URL(string: "x-apple.systempreferences:com.apple.Passwords-Settings.extension") { NSWorkspace.shared.open(u) }
  }

  /// Keep the AI's page in the window, under the DayShirube screen and fully transparent, so it lays out and runs like a
  /// visible page. It takes no click or key there. It leaves the window when the AI has not used it for a while; the page stays.
  func placeBehind(_ p: Panel) {
    guard p !== shown, let root = web.superview else { return }
    p.behind = true
    p.view.alphaValue = 0
    p.view.layer?.cornerRadius = 0
    p.view.frame = web.frame
    if p.view.superview !== root { root.addSubview(p.view, positioned: .below, relativeTo: web) }
    p.rest?.cancel()
    let rest = DispatchWorkItem { [weak self, weak p] in
      guard let p, p !== self?.shown else { return }
      p.view.removeFromSuperview()
    }
    p.rest = rest
    DispatchQueue.main.asyncAfter(deadline: .now() + 180, execute: rest)
  }
  func makePanel(_ id: String) -> Panel {
    let p = Panel(id: id, zoom: web.pageZoom)
    p.onCredential = { [weak self] host, user, pw in self?.offerSave(host, user, pw) }
    p.onState = { [weak self] p in
      var creation: [String: Any] = [:]
      if let host = p.creation["host"] as? String, p.view.url?.scheme == "https",
         host == p.view.url?.host, self?.neverSave().contains(host) == false { creation = p.creation }
      let e: [String: Any] = ["id": p.id, "url": p.view.url?.absoluteString ?? "", "title": p.view.title ?? "",
                              "canBack": p.view.canGoBack, "canForward": p.view.canGoForward, "loading": p.view.isLoading, "icon": p.icon,
                              "creation": creation]
      if let d = try? JSONSerialization.data(withJSONObject: e), let s = String(data: d, encoding: .utf8) {
        self?.web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webEvent(\(s))")
      }
    }
    p.onNewTab = { [weak self] u in
      let arg = (try? JSONSerialization.data(withJSONObject: [u.absoluteString], options: [])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
      self?.web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webOpen(\(arg)[0])")
    }
    panels[id] = p
    return p
  }

  // --demo-web: 右パネルの Web でページを開き、下の画面と重ねた窓の画像を残す
  func runDemoWeb(_ u: URL) {
    let js = "(() => { try { chatOpenWeb(new URL(\(String(reflecting: u.absoluteString))), 'demo'); return 'ok ' + chatVisible(); } catch (e) { return 'error ' + e; } })()"
    web.evaluateJavaScript(js) { r, e in log("[demo-web] 右パネルを開く: \(r ?? e ?? "")") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [self] in
      if ProcessInfo.processInfo.environment["DAYSHIRUBE_DEMO_PDF"] != nil { savePDF(nil) }
      if let js = ProcessInfo.processInfo.environment["DAYSHIRUBE_DEMO_JS"] { web.evaluateJavaScript(js) { r, e in log("[demo-web] js: \(r ?? e ?? "")") } }
      shown?.extract { log("[demo-web] page text: \($0.prefix(160))") }
      if let js = ProcessInfo.processInfo.environment["DAYSHIRUBE_DEMO_PANEL_JS"] { shown?.view.evaluateJavaScript(js) { r, e in log("[demo-web] panel js: \(r ?? e ?? "")") } }   // e.g. fill a test login form
      log("[demo-web] 重ねた位置: \(shown.map { NSStringFromRect($0.view.frame) } ?? "（出ていない）") 窓: \(NSStringFromRect(web.frame))")
      if let hold = ProcessInfo.processInfo.environment["DAYSHIRUBE_DEMO_HOLD"].flatMap(Double.init) { DispatchQueue.main.asyncAfter(deadline: .now() + hold) { NSApp.terminate(nil) }; return }   // keep the window for a screenshot
      snap(web) { main in self.snap(self.shown?.view) { panel in
        if let main, let f = self.shown?.view.frame {
          let out = NSImage(size: self.web.frame.size); out.lockFocus()
          main.draw(in: NSRect(origin: .zero, size: out.size)); panel?.draw(in: f)
          out.unlockFocus()
          if let t = out.tiffRepresentation, let rep = NSBitmapImageRep(data: t), let png = rep.representation(using: .png, properties: [:]), let path = self.snapshotPath {
            try? png.write(to: URL(fileURLWithPath: path)); log("画像: \(path)")
          }
        }
        NSApp.terminate(nil)
      } }
    }
  }
  func snap(_ v: WKWebView?, _ done: @escaping (NSImage?) -> Void) {
    guard let v else { return done(nil) }
    v.takeSnapshot(with: nil) { img, _ in done(img) }
  }

  // ---- 窓・メニュー ----
  // Full-screen AppKit chrome slides over the web view. Reserve space only
  // for the floating search bar, in CSS pixels, without resizing the page.
  private func syncFullScreenInset() {
    let menu = max(NSStatusBar.system.thickness, NSApp.mainMenu?.menuBarHeight ?? 0)
    let height = window.styleMask.contains(.fullScreen) ? ceil((menu + titleBarHeight) / web.pageZoom) : 0
    callHost("fullScreenInset", height)
  }
  func windowWillEnterFullScreen(_ n: Notification) {
    titleBarHeight = window.frame.height - window.contentLayoutRect.height
  }
  func windowDidEnterFullScreen(_ n: Notification) { syncFullScreenInset() }
  func windowDidExitFullScreen(_ n: Notification) { syncFullScreenInset() }
  func windowDidChangeScreen(_ n: Notification) {
    if window.styleMask.contains(.fullScreen) { syncFullScreenInset() }
  }
  func windowShouldClose(_ s: NSWindow) -> Bool { NSApp.terminate(nil); return true }   // 窓を閉じたらアプリも終わる（serve は裏で動き続ける）
  func applicationWillTerminate(_ n: Notification) { clearCopiedSecret() }
  // false: closing the main window already quits (above). With true, the quick window going away while the main one is hidden quit the app.
  func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { false }
  func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }

  @objc func zoom(_ s: NSMenuItem) {
    let z = s.tag == 0 ? 1.0 : min(3.0, max(0.5, web.pageZoom + (s.tag > 0 ? 0.1 : -0.1)))
    web.pageZoom = z; UserDefaults.standard.set(z, forKey: ZOOM_KEY)
    syncFullScreenInset()
    for p in panels.values { p.view.pageZoom = z }   // 右パネルのページも同じ倍率に
  }
  // Cmd+F / Cmd+L work on the right-panel page that is showing: the page's own box (in the DayShirube screen) takes focus
  @objc func findInPage(_ s: Any?) {
    guard shown != nil else { return }
    window.makeFirstResponder(web); web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webFind && DayShirubeHost.webFind()")
  }
  @objc func focusAddress(_ s: Any?) {
    guard shown != nil else { return }
    window.makeFirstResponder(web); web.evaluateJavaScript("window.DayShirubeHost && DayShirubeHost.webFocusAddr && DayShirubeHost.webFocusAddr()")
  }
  // Print / save as PDF the right-panel page that is showing (the print dialog also has "PDF > Save as PDF")
  @objc func printPage(_ s: Any?) {
    guard let p = shown?.view else { return }
    let op = p.printOperation(with: NSPrintInfo.shared)
    op.view?.frame = p.bounds
    op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
  }
  // Save the page as a PDF straight into ~/Downloads and show it in Finder
  @objc func savePDF(_ s: Any?) {
    guard let p = shown, let url = p.view.url else { return }
    let name = ((p.view.title ?? "").isEmpty ? (url.host ?? "page") : p.view.title!).replacingOccurrences(of: "/", with: "-")
    let dest = uniqueDownload(String(name.prefix(80)) + ".pdf")
    let info = NSPrintInfo.shared.copy() as! NSPrintInfo
    info.jobDisposition = .save
    info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = dest
    let op = p.view.printOperation(with: info)
    op.showsPrintPanel = false; op.showsProgressPanel = false
    op.view?.frame = p.view.bounds
    op.runModal(for: window, delegate: self, didRun: #selector(pdfDone(_:success:contextInfo:)), contextInfo: Unmanaged.passRetained(dest as NSURL).toOpaque())
  }
  @objc func pdfDone(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
    guard let c = contextInfo else { return }
    let dest = Unmanaged<NSURL>.fromOpaque(c).takeRetainedValue() as URL
    if success { NSWorkspace.shared.activateFileViewerSelecting([dest]) } else { log("PDF を保存できませんでした: \(dest.path)") }
  }
  @objc func reload(_ s: Any?) { web.reload() }
  @objc func openInBrowser(_ s: Any?) { if let u = web.url { NSWorkspace.shared.open(u) } }
  @objc func showLog(_ s: Any?) { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: LOG_PATH)]) }

  func buildMenu() {
    let main = NSMenu()
    func item(_ title: String, _ sel: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, tag: Int = 0, target: AnyObject? = nil) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: sel, keyEquivalent: key); i.keyEquivalentModifierMask = mods; i.tag = tag; i.target = target; return i
    }
    func submenu(_ title: String, _ items: [NSMenuItem]) {
      let top = NSMenuItem(); let m = NSMenu(title: title); items.forEach { m.addItem($0) }; top.submenu = m; main.addItem(top)
    }
    submenu(APP_NAME, [
      item("\(APP_NAME) について", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
      .separator(),
      item("パスワードをすばやく使う（\(QUICK_LABEL)）", #selector(showQuick(_:)), target: self), .separator(),
      item("\(APP_NAME) を隠す", #selector(NSApplication.hide(_:)), "h"),
      item("ほかを隠す", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("すべてを表示", #selector(NSApplication.unhideAllApplications(_:))),
      .separator(),
      item("\(APP_NAME) を終了", #selector(NSApplication.terminate(_:)), "q"),
    ])
    submenu("編集", [
      item("取り消す", Selector(("undo:")), "z"), item("やり直す", Selector(("redo:")), "z", [.command, .shift]), .separator(),
      item("カット", #selector(NSText.cut(_:)), "x"), item("コピー", #selector(NSText.copy(_:)), "c"),
      item("ペースト", #selector(NSText.paste(_:)), "v"), item("すべてを選択", #selector(NSText.selectAll(_:)), "a"),
    ])
    submenu("表示", [
      item("再読み込み", #selector(reload(_:)), "r", target: self), .separator(),
      item("ページを印刷…", #selector(printPage(_:)), "p", target: self),
      item("ページを PDF で保存", #selector(savePDF(_:)), "p", [.command, .shift], target: self), .separator(),
      item("ページ内を検索", #selector(findInPage(_:)), "f", target: self),
      item("アドレス欄へ移動", #selector(focusAddress(_:)), "l", target: self), .separator(),
      item("拡大", #selector(zoom(_:)), "+", tag: 1, target: self), item("縮小", #selector(zoom(_:)), "-", tag: -1, target: self),
      item("実際のサイズ", #selector(zoom(_:)), "0", tag: 0, target: self), .separator(),
      item("ブラウザで開く", #selector(openInBrowser(_:)), "", target: self),
      item("ログを表示", #selector(showLog(_:)), "", target: self),
    ])
    submenu("ウインドウ", [
      item("しまう", #selector(NSWindow.performMiniaturize(_:)), "m"), item("拡大／縮小", #selector(NSWindow.performZoom(_:))),
      item("閉じる", #selector(NSWindow.performClose(_:)), "w"),
    ])
    NSApp.mainMenu = main
  }
}

let args = Array(CommandLine.arguments.dropFirst())
#if CHROME_DEV
if let origin = args.first, origin.hasPrefix("chrome-extension://") {
  guard IS_DEV, (origin == ChromeBridge.caller || origin == ChromeBridge.browseCaller), ChromeBridge.trustedParent() else { exit(1) }
  ChromeBridge.relay(origin)
  exit(0)
}
#endif
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let host = Host()
func value(_ name: String) -> String? { args.firstIndex(of: name).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
host.directURL = value("--url").flatMap { URL(string: $0) }
host.snapshotPath = value("--snapshot")
host.wantFeatures = args.contains("--features")
host.demoQuick = args.contains("--demo-quick")
host.demoWeb = value("--demo-web").flatMap { URL(string: $0) }
app.delegate = host
app.run()
