// Dev only. Chrome launches a second copy of the app as a one-shot native
// messaging host. The two processes verify each other's running code before
// exchanging a single bounded request/reply over a local socket.
import Foundation
import Security
import Darwin

enum ChromeBridge {
  static let browseCaller = "chrome-extension://pmkehihgphpakenlnifpdmldcihmnjel/"
  static let caller = "chrome-extension://aedhahkimjhjkceglmncbiolejgkcidb/"
  typealias Message = [String: Any]
  typealias Completion = (Message) -> Void
  #if CHROME_FIXTURE
  private static let path = "/tmp/dayshirube-fixture-\(getuid())/chrome.sock"
  #else
  private static let path = "/tmp/dayshirube-dev-\(getuid())/chrome.sock"
  #endif
  private static let flags = SecCSFlags(rawValue: 0)

  static func trustedParent() -> Bool {
    let pid = getppid()
    var code: SecCode?, requirement: SecRequirement?
    let rule = "anchor apple generic and identifier \"com.google.Chrome\" and certificate leaf[subject.OU] = \"EQHXZ8M8AV\""
    return pid > 1 && SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: pid] as CFDictionary, flags, &code) == errSecSuccess
      && SecRequirementCreateWithString(rule as CFString, flags, &requirement) == errSecSuccess
      && SecCodeCheckValidity(code!, flags, requirement) == errSecSuccess && getppid() == pid
  }

  private static func identity(_ code: SecCode) -> Data? {
    var item: SecStaticCode?, info: CFDictionary?
    guard SecCodeCheckValidity(code, flags, nil) == errSecSuccess,
          SecCodeCopyStaticCode(code, flags, &item) == errSecSuccess,
          SecCodeCopySigningInformation(item!, flags, &info) == errSecSuccess else { return nil }
    return (info as? [String: Any])?[kSecCodeInfoUnique as String] as? Data
  }

  private static func sameBuild(_ fd: Int32) -> Bool {
    var token = audit_token_t(), size = socklen_t(MemoryLayout<audit_token_t>.size)
    var uid: uid_t = 0, gid: gid_t = 0
    guard getpeereid(fd, &uid, &gid) == 0, uid == getuid(),
          getsockopt(fd, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &size) == 0,
          size == MemoryLayout<audit_token_t>.size else { return false }
    var own: SecCode?, peer: SecCode?
    let attrs = [kSecGuestAttributeAudit: Data(bytes: &token, count: Int(size))]
    guard SecCodeCopySelf(flags, &own) == errSecSuccess,
          SecCodeCopyGuestWithAttributes(nil, attrs as CFDictionary, flags, &peer) == errSecSuccess,
          let hash = identity(own!) else { return false }
    return identity(peer!) == hash
  }

  private static func address(_ op: (UnsafePointer<sockaddr>, socklen_t) -> Int32) -> Int32 {
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    withUnsafeMutableBytes(of: &addr.sun_path) { buf in buf.copyBytes(from: path.utf8) }
    return withUnsafePointer(to: &addr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { op($0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    }
  }

  private static func configure(_ fd: Int32, _ seconds: Int) {
    var one: Int32 = 1, timeout = timeval(tv_sec: seconds, tv_usec: 0)
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
    for option in [SO_RCVTIMEO, SO_SNDTIMEO] {
      setsockopt(fd, SOL_SOCKET, option, &timeout, socklen_t(MemoryLayout<timeval>.size))
    }
    _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
  }

  private static func readBytes(_ fd: Int32, _ n: Int) -> Data? {
    var data = Data(count: n)
    let ok = data.withUnsafeMutableBytes { (buf: UnsafeMutableRawBufferPointer) -> Bool in
      var offset = 0
      while offset < n {
        let got = read(fd, buf.baseAddress!.advanced(by: offset), n - offset)
        if got < 0 && errno == EINTR { continue }
        if got <= 0 { return false }
        offset += got
      }
      return true
    }
    return ok ? data : nil
  }

  private static func receive(_ fd: Int32, limit: Int) -> Message? {
    guard let header = readBytes(fd, 4) else { return nil }
    let n = header.withUnsafeBytes { Int($0.loadUnaligned(as: UInt32.self)) }
    guard n > 0, n <= limit, let data = readBytes(fd, n) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? Message
  }

  @discardableResult private static func send(_ fd: Int32, _ message: Message) -> Bool {
    guard JSONSerialization.isValidJSONObject(message), let data = try? JSONSerialization.data(withJSONObject: message), data.count <= 65536 else { return false }
    var n = UInt32(data.count)
    let frame = Data(bytes: &n, count: 4) + data
    return frame.withUnsafeBytes { buf in
      var offset = 0
      while offset < frame.count {
        let wrote = write(fd, buf.baseAddress!.advanced(by: offset), frame.count - offset)
        if wrote < 0 && errno == EINTR { continue }
        if wrote <= 0 { return false }
        offset += wrote
      }
      return true
    }
  }

  // Accept only canonical HTTPS origins (no paths, credentials, fragments or query).
  static func request(_ input: Message?) -> Message? {
    guard let m = input, let origin = m["origin"] as? String, origin.utf8.count <= 300,
          let u = URLComponents(string: origin), u.scheme == "https", let host = u.percentEncodedHost, !host.isEmpty,
          origin == "https://" + host + (u.port.map { ":\($0)" } ?? ""),
          let mode = m["mode"] as? String else { return nil }
    // Ask Dev for approval without transferring any field value.
    if mode == "requestSave" {
      return m.count == 2 ? ["origin": origin, "mode": mode] : nil
    }
    if mode == "filled" || mode == "aborted" || mode == "changed" || mode == "store" {
      guard let receipt = m["receipt"] as? String, receipt.utf8.count == 24,
            Data(base64Encoded: receipt)?.count == 18 else { return nil }
      if mode == "store" {
        guard m.count == 4, let pw = m["pw"] as? String, !pw.isEmpty, pw.utf8.count <= 4096 else { return nil }
        return ["origin": origin, "mode": mode, "receipt": receipt, "pw": pw]
      }
      guard m.count == 3 else { return nil }
      return ["origin": origin, "mode": mode, "receipt": receipt]
    }
    guard m.count == 4, let count = m["count"] as? Int, let length = m["length"] as? Int,
          (mode == "login" && count == 1 && length == 0) || (mode == "create" && (1...2).contains(count) && (12...128).contains(length))
      else { return nil }
    return ["origin": origin, "mode": mode, "count": count, "length": length]
  }

  // Browsing messages cannot name password operations or carry page content.
  static func browseRequest(_ input: Message?) -> Message? {
    guard let m = input, m["mode"] as? String == "browse",
          let origin = m["origin"] as? String, origin.utf8.count < 170,
          let u = URLComponents(string: origin), u.scheme == "https",
          let host = u.percentEncodedHost, !host.isEmpty, origin == "https://" + host,
          let action = m["action"] as? String else { return nil }
    if action == "claim" { return m.count == 3 ? m : nil }
    guard m.count == 4, ["check","done","stop","blocked","changed","shown"].contains(action),
          let ticket = m["ticket"] as? String, UUID(uuidString: ticket) != nil else { return nil }
    return m
  }

  // Health checks carry no site, identifiers or form data and never enter the vault.
  private static func health(_ m: Message?) -> Message? {
    guard let m, m.count == 1, m["mode"] as? String == "ping" else { return nil }
    return ["mode":"ping"]
  }

  static func relay(_ origin: String) {
    guard origin == caller || origin == browseCaller else { return }
    let input = receive(STDIN_FILENO, limit: 32768)
    guard let req = health(input) ?? (origin == caller ? request(input) : browseRequest(input)) else { return }
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { return }
    defer { close(fd) }
    configure(fd, 90)
    guard address({connect(fd, $0, $1)}) == 0, sameBuild(fd), send(fd, req),
          let reply = receive(fd, limit: 65536) else { return }
    send(STDOUT_FILENO, reply)
  }

  static func listenForChrome(_ handler: @escaping (Message, @escaping Completion) -> Void) {
    let dir = (path as NSString).deletingLastPathComponent
    var st = stat()
    guard (mkdir(dir, 0o700) == 0 || errno == EEXIST), lstat(dir, &st) == 0,
          st.st_uid == getuid(), st.st_mode & S_IFMT == S_IFDIR, st.st_mode & 0o077 == 0 else { return }
    let lock = open(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
    guard lock >= 0 else { return }
    guard flock(lock, LOCK_EX | LOCK_NB) == 0 else { close(lock); return }
    let server = socket(AF_UNIX, SOCK_STREAM, 0)
    unlink(path)
    guard server >= 0, address({bind(server, $0, $1)}) == 0, listen(server, 3) == 0 else { close(server); close(lock); return }
    _ = fcntl(server, F_SETFD, FD_CLOEXEC)
    DispatchQueue.global(qos: .utility).async {
      defer { close(server); unlink(path); close(lock) }
      while true {
        let fd = accept(server, nil, nil)
        if fd < 0 { if errno == EINTR { continue }; return }
        configure(fd, 3)
        guard sameBuild(fd) else { close(fd); continue }
        let input = receive(fd, limit: 32768)
        if health(input) != nil {
          send(fd, ["status":"connected"])
          close(fd)
          continue
        }
        guard let req = request(input) ?? browseRequest(input) else { close(fd); continue }
        DispatchQueue.main.async {
          var sent = false
          let finish: Completion = { msg in
            guard !sent else { return }
            sent = true
            DispatchQueue.global().async { send(fd, msg); close(fd) }
          }
          DispatchQueue.main.asyncAfter(deadline: .now() + 90) { finish(["status": "cancel"]) }
          handler(req, finish)
        }
      }
    }
  }
}
