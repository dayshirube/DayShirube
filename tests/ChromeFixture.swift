// An isolated native host for Chrome for Testing. Never links the app or vault.
import Foundation
#if CHROME_FIXTURE
@main enum Fixture {
  static func main() {
    if let origin = CommandLine.arguments.dropFirst().first {
      ChromeBridge.relay(origin)
      return
    }
    ChromeBridge.listenForChrome { req, done in
      guard let origin = req["origin"] as? String, origin == "https://login.example.test" else {
        done(["status": "missing"]); return
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
        done(["status": "fill", "user": "demo", "pw": req["mode"] as? String == "login" ? "fixture-login" : "fixture-new"])
      }
    }
    dispatchMain()
  }
}
#endif
