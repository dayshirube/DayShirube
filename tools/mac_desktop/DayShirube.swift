// DayShirube.app の本体（tools/mac_app.py が swiftc で組み立てる）。
// 同梱の Python で first_run.py --from-app --window を動かし（serve は今までどおり LaunchAgent で裏に残る）、
// 出てきた DAYSHIRUBE_READY=<URL> を自分の窓（WKWebView）で開く。ブラウザは開かない。
// 設計: docs/release.md の「Mac のアプリ」。右パネルの Web を重ねる部分は、次の段階で足す。
//
// 試験用の引数（普段は使わない）:
//   --url <URL>        Python を動かさず、このアドレスを開く（画面だけの確認）
//   --snapshot <png>   開いて落ち着いたら窓の画像を保存して終わる
//   --features         開いたページで、音声・マイク・クリップボードなどの機能が使えるかを標準出力に出して終わる
//   --workspace/--port そのまま first_run.py へ渡す
import AppKit
import WebKit

let HOME = NSHomeDirectory()
let LOG_PATH = HOME + "/Library/Logs/DayShirube.log"
let PYTHON_PAGE = URL(string: "https://www.python.org/downloads/macos/")!
let ZOOM_KEY = "dayshirube.pageZoom"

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
    // 同梱が無い（この Mac の種類の分が無い）ときは、Mac の Python 3.10 以上
    for dir in ["\(HOME)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
      let p = dir + "/python3"
      guard FileManager.default.isExecutableFile(atPath: p) else { continue }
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

// ---- 窓 ----
final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var status: NSTextField!
  var spinner: NSProgressIndicator!
  var core: Core?
  var port: Int?
  var snapshotPath: String?
  var wantFeatures = false
  var directURL: URL?
  var observers: [NSKeyValueObservation] = []
  var downloads: [ObjectIdentifier: URL] = [:]

  func applicationDidFinishLaunching(_ n: Notification) {
    let cfg = WKWebViewConfiguration()
    web = WKWebView(frame: .zero, configuration: cfg)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.setValue(false, forKey: "drawsBackground")
    if ProcessInfo.processInfo.environment["DAYSHIRUBE_APP_INSPECT"] != nil, #available(macOS 13.3, *) { web.isInspectable = true }
    let z = UserDefaults.standard.double(forKey: ZOOM_KEY); if z >= 0.5 && z <= 3 { web.pageZoom = z }
    observers.append(web.observe(\.title) { [weak self] w, _ in self?.window.title = (w.title?.isEmpty == false ? w.title! : "DayShirube") })

    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "DayShirube"
    window.minSize = NSSize(width: 480, height: 400)
    window.delegate = self
    window.isReleasedWhenClosed = false
    let root = NSView(frame: window.contentRect(forFrameRect: window.frame))
    web.frame = root.bounds; web.autoresizingMask = [.width, .height]; web.isHidden = true
    root.addSubview(web)
    status = NSTextField(labelWithString: "DayShirube を起動しています…")
    status.font = .systemFont(ofSize: 15); status.textColor = .secondaryLabelColor
    spinner = NSProgressIndicator(); spinner.style = .spinning; spinner.controlSize = .regular; spinner.startAnimation(nil)
    for v in [status!, spinner!] as [NSView] { v.translatesAutoresizingMaskIntoConstraints = false; root.addSubview(v) }
    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: root.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: root.centerYAnchor, constant: -14),
      status.centerXAnchor.constraint(equalTo: root.centerXAnchor), status.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 12),
    ])
    window.contentView = root
    // 画面（メニューバーと Dock を除いた部分）に収める。前回の大きさがあれば、それを使う
    if let vf = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame { window.setFrame(vf.insetBy(dx: 12, dy: 8), display: false) }
    window.setFrameAutosaveName("DayShirubeMain")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    buildMenu()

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

  func fail(_ m: String) {
    log("失敗: \(m)")
    if snapshotPath != nil || wantFeatures { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }
    let a = NSAlert(); a.alertStyle = .critical; a.messageText = "DayShirube を開けませんでした"; a.informativeText = m
    a.addButton(withTitle: "閉じる")
    if m.contains("Python 3.10") { a.addButton(withTitle: "Python のページを開く") }
    if a.runModal() == .alertSecondButtonReturn { NSWorkspace.shared.open(PYTHON_PAGE) }
    NSApp.terminate(nil)
  }

  // 読み込めたら、画面を出す。試験用の引数があれば、少し待って処理する
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    web.isHidden = false; status.isHidden = true; spinner.isHidden = true; spinner.stopAnimation(nil)
    if wantFeatures { DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.printFeatures() } }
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
    let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: HOME + "/Downloads")
    let safe = (name as NSString).lastPathComponent.isEmpty ? "download" : (name as NSString).lastPathComponent
    var dest = dir.appendingPathComponent(safe), n = 1
    let base = (safe as NSString).deletingPathExtension, ext = (safe as NSString).pathExtension
    while FileManager.default.fileExists(atPath: dest.path) { dest = dir.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)"); n += 1 }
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

  // ---- 窓・メニュー ----
  func windowShouldClose(_ s: NSWindow) -> Bool { NSApp.terminate(nil); return true }   // 窓を閉じたらアプリも終わる（serve は裏で動き続ける）
  func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }
  func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }

  @objc func zoom(_ s: NSMenuItem) {
    let z = s.tag == 0 ? 1.0 : min(3.0, max(0.5, web.pageZoom + (s.tag > 0 ? 0.1 : -0.1)))
    web.pageZoom = z; UserDefaults.standard.set(z, forKey: ZOOM_KEY)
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
    submenu("DayShirube", [
      item("DayShirube について", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
      .separator(),
      item("DayShirube を隠す", #selector(NSApplication.hide(_:)), "h"),
      item("ほかを隠す", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("すべてを表示", #selector(NSApplication.unhideAllApplications(_:))),
      .separator(),
      item("DayShirube を終了", #selector(NSApplication.terminate(_:)), "q"),
    ])
    submenu("編集", [
      item("取り消す", Selector(("undo:")), "z"), item("やり直す", Selector(("redo:")), "z", [.command, .shift]), .separator(),
      item("カット", #selector(NSText.cut(_:)), "x"), item("コピー", #selector(NSText.copy(_:)), "c"),
      item("ペースト", #selector(NSText.paste(_:)), "v"), item("すべてを選択", #selector(NSText.selectAll(_:)), "a"),
    ])
    submenu("表示", [
      item("再読み込み", #selector(reload(_:)), "r", target: self), .separator(),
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
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let host = Host()
func value(_ name: String) -> String? { args.firstIndex(of: name).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
host.directURL = value("--url").flatMap { URL(string: $0) }
host.snapshotPath = value("--snapshot")
host.wantFeatures = args.contains("--features")
app.delegate = host
app.run()
