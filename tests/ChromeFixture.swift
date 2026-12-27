// An isolated native host for Chrome for Testing. Never links the app or vault.
import Foundation
#if CHROME_FIXTURE
@main enum Fixture {
  static func main() {
    if let origin = CommandLine.arguments.dropFirst().first {
      ChromeBridge.relay(origin)
      return
    }
    var guide = true
    ChromeBridge.listenForChrome { req, done in
      guard let origin = req["origin"] as? String,
            origin == (req["mode"] as? String == "browse" ? "https://docs.example.test" : "https://login.example.test") else {
        done(["status": "missing"]); return
      }
      if req["mode"] as? String == "browse" {
        if req["action"] as? String == "claim" {
          if guide {
            guide = false
            done(["status":"guide", "labels":["Windows","検索欄"], "ticket":UUID().uuidString,
                  "until":Date().timeIntervalSince1970 * 1000 + 30000])
            return
          }
          done(["status":"plan", "ticket":UUID().uuidString, "query":"fixture",
                "steps":["Windows","Read"], "until":Date().timeIntervalSince1970 * 1000 + 30000])
        } else { done(["status":"ok"]) }
        return
      }
      let loginReceipt = "0123456789abcdefghijklmn"
      let createReceipt = "abcdefghijklmnopqrstuvwx"
      let directReceipt = String(repeating: "D", count: 24)
      if req["mode"] as? String == "requestSave" {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
          done(["status": "approved", "receipt": directReceipt])
        }
        return
      }
      if req["mode"] as? String == "store" {
        if req["receipt"] as? String == directReceipt && req["pw"] as? String == "fixture-decline" {
          done(["status": "kept"]); return
        }
        let ok = req["receipt"] as? String == directReceipt && req["pw"] as? String == "fixture-direct"
        done(["status": ok ? "saved" : "unsaved"])
        return
      }
      let rotation = String(repeating: "R", count: 24)
      let outcome = String(repeating: "X", count: 24)
      if req["mode"] as? String == "create" && req["length"] as? Int == 17 {
        done(["status":"fill", "pw":"fixture-new", "receipt":rotation, "rotation":true])
        return
      }
      if let receipt = req["receipt"] as? String {
        if receipt == rotation && req["mode"] as? String == "filled" {
          done(["status":"kept", "outcome":outcome]); return
        }
        if receipt == outcome && req["mode"] as? String == "changed" {
          done(["status":"detected"]); return
        }
        let status = receipt == loginReceipt ? "saved" : receipt == createReceipt ? "separate" : "unsaved"
        done(["status": req["mode"] as? String == "filled" ? status : "cancel"])
        return
      }
      let login = req["mode"] as? String == "login"
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
        let receipt = req["length"] as? Int == 16 ? String(repeating: "A", count: 24) : (login ? loginReceipt : createReceipt)
        done(["status": "fill", "user": "demo", "pw": login ? "fixture-login" : "fixture-new",
              "receipt": receipt])
      }
    }
    dispatchMain()
  }
}
#endif
