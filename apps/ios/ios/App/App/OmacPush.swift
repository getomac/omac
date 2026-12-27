import Foundation
import UIKit
import UserNotifications
import WebKit

// The app's notifications (#1830): APNs, since a WKWebView has no Web Push.
//
// - The cockpit's page asks through the message handler `omacPush` ({id, verb, …}: state, enable, credentials, disable,
//   badge, ready) and hears back with the window event `omacPush:answer` ({id, …}); packages/cockpit/web/src/nativePush.ts.
// - A tap opens the notification's card (`omacPush:open`), kept until the page says it is ready after a cold start; a
//   live activity's tap too (OmacLive.swift, the Widgets extension).
// - A button of the notification (its `omac.actions`, decided by the Core, packages/cockpit/core/apns.ts) is sent here,
//   in Swift, since the page does not run when iOS wakes the app for it: the request the card's own button sends, to
//   the Core the page registered, with that device's token, both kept in the keychain the share extension reads too
//   (OmacCore.swift).
final class OmacPush: NSObject, UNUserNotificationCenterDelegate, WKScriptMessageHandler {
    static let shared = OmacPush()

    private static let tokenDefault = "omac.push.token"
    private static let registeredDefault = "omac.push.registered"

    weak var webView: WKWebView?
    private var pageReady = false
    private var pendingCard: String?
    private var waitingToken: ((String?) -> Void)?

    // Debug builds talk to the APNs sandbox, TestFlight and the App Store to production.
    #if DEBUG
    private let environment = "sandbox"
    #else
    private let environment = "production"
    #endif

    // MARK: The page

    func attach(to webView: WKWebView) {
        self.webView = webView
        pageReady = false
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "omacPush")
        webView.configuration.userContentController.add(self, name: "omacPush")
        UNUserNotificationCenter.current().delegate = self
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let id = body["id"], let verb = body["verb"] as? String else { return }
        let answer: ([String: Any]) -> Void = { [weak self] data in
            var detail = data
            detail["id"] = id
            self?.dispatch("omacPush:answer", detail)
        }
        switch verb {
        case "state":
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                answer(self.state(settings.authorizationStatus))
            }
        case "enable":
            enable(answer)
        case "credentials":
            guard let origin = body["origin"] as? String, origin.hasPrefix("https://"), let token = body["token"] as? String, !token.isEmpty else {
                return answer(["error": "credentials: an https origin and a token"])
            }
            OmacCore.keep(origin: origin, token: token)
            OmacSiri.refresh()
            answer(["ok": true])
        case "disable":
            // The Core's address and token stay: the Share menu and Siri send with them (#1882).
            DispatchQueue.main.async { UIApplication.shared.unregisterForRemoteNotifications() }
            UserDefaults.standard.set(false, forKey: Self.registeredDefault)
            answer(["ok": true])
        case "badge":
            setBadge((body["count"] as? NSNumber)?.intValue ?? 0)
            answer(["ok": true])
        case "ready":
            pageReady = true
            if let card = pendingCard {
                pendingCard = nil
                dispatch("omacPush:open", ["card": card])
            }
            answer(["ok": true])
        default:
            if !OmacLive.shared.handle(verb, answer: answer) { answer(["error": "unknown verb \(verb)"]) }
        }
    }

    private func state(_ status: UNAuthorizationStatus) -> [String: Any] {
        let permission: String
        switch status {
        case .authorized, .provisional, .ephemeral: permission = "granted"
        case .denied: permission = "denied"
        default: permission = "notDetermined"
        }
        var state: [String: Any] = ["permission": permission, "environment": environment,
                                    "registered": UserDefaults.standard.bool(forKey: Self.registeredDefault) && OmacCore.credentials() != nil]
        if let token = UserDefaults.standard.string(forKey: Self.tokenDefault) { state["token"] = token }
        return state
    }

    private func enable(_ answer: @escaping ([String: Any]) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            guard granted else { return answer(["permission": "denied"]) }
            DispatchQueue.main.async {
                self.waitingToken = { token in
                    guard let token else { return answer(["permission": "granted", "error": "APNs gave no device token"]) }
                    UserDefaults.standard.set(true, forKey: Self.registeredDefault)
                    answer(["permission": "granted", "token": token, "environment": self.environment])
                }
                UIApplication.shared.registerForRemoteNotifications()
            }
        }
    }

    // From AppDelegate: APNs's answer to registerForRemoteNotifications.
    func registered(deviceToken: Data?) {
        let token = deviceToken.map { $0.map { String(format: "%02x", $0) }.joined() }
        if let token { UserDefaults.standard.set(token, forKey: Self.tokenDefault) }
        DispatchQueue.main.async {
            self.waitingToken?(token)
            self.waitingToken = nil
        }
    }

    private func dispatch(_ event: String, _ detail: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: detail), let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(event)', { detail: \(json) }))")
        }
    }

    private func setBadge(_ count: Int) {
        UNUserNotificationCenter.current().setBadgeCount(max(0, count))
    }

    // MARK: Notifications

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound, .badge])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let card = info["card"] as? String ?? ""
        let chosen = response.actionIdentifier
        if chosen == UNNotificationDefaultActionIdentifier {
            open(card)
            return completionHandler()
        }
        let omac = info["omac"] as? [String: Any]
        guard let action = (omac?["actions"] as? [[String: Any]])?.first(where: { $0["id"] as? String == chosen }),
              let request = action["request"] as? [String: Any] else { return completionHandler() }
        let text = (response as? UNTextInputNotificationResponse)?.userText ?? ""
        let failed = omac?["failed"] as? String ?? ""
        var task: UIBackgroundTaskIdentifier = .invalid
        task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task) }
        // URLSession answers on its own queue; the completion handler drives UIKit, which aborts off the main thread.
        send(request, text: text) { ok in
            DispatchQueue.main.async {
                if ok {
                    self.oneLess()
                } else {
                    self.tellNotSent(response.notification.request.content, failed: failed)
                }
                completionHandler()
                UIApplication.shared.endBackgroundTask(task)
            }
        }
    }

    // A notification's card, or a live activity's (omac://card, App.swift).
    func open(_ card: String) {
        guard !card.isEmpty else { return }
        if pageReady { dispatch("omacPush:open", ["card": card]) } else { pendingCard = card }
    }

    // The request of a button: its path under /api/ on the Core the page registered, its body with the text typed and a
    // key of its own put in, this device's token.
    private func send(_ request: [String: Any], text: String, done: @escaping (Bool) -> Void) {
        guard let path = request["path"] as? String else { return done(false) }
        let key = UUID().uuidString
        call(path, body: Self.filled(request["body"] ?? [:], text: text, key: key)) { ok, _ in done(ok) }
    }

    // A POST of BODY to PATH under /api/ on the Core the page registered, with this device's token: whether it was taken,
    // and what the Core said. The app's, the share extension's and Siri's one way there (Shared/OmacCore.swift).
    func call(_ path: String, body: Any, done: @escaping (Bool, [String: Any]?) -> Void) {
        OmacCore.call(path, body: body, done: done)
    }

    // This device's APNs token, once registered.
    static func deviceToken() -> String? {
        UserDefaults.standard.string(forKey: tokenDefault)
    }

    private static func filled(_ value: Any, text: String, key: String) -> Any {
        switch value {
        case let string as String: return string.replacingOccurrences(of: "{{text}}", with: text).replacingOccurrences(of: "{{key}}", with: key)
        case let list as [Any]: return list.map { filled($0, text: text, key: key) }
        case let object as [String: Any]: return object.mapValues { filled($0, text: text, key: key) }
        default: return value
        }
    }

    // A card answered from its notification waits no more: one less on the icon, and the Core counts from there.
    private func oneLess() {
        DispatchQueue.main.async {
            let count = max(0, UIApplication.shared.applicationIconBadgeNumber - 1)
            self.setBadge(count)
            self.send(["path": "/api/push/apns/badge", "body": ["count": count]], text: "") { _ in }
        }
    }

    // A button that could not be sent (the Core out of reach, the card already answered): said at once, the same card
    // a tap opens, nothing decided in the user's place.
    private func tellNotSent(_ content: UNNotificationContent, failed: String) {
        let note = UNMutableNotificationContent()
        note.title = content.title
        note.body = failed.isEmpty ? content.body : failed
        note.userInfo = ["card": content.userInfo["card"] ?? ""]
        note.threadIdentifier = content.threadIdentifier
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: note, trigger: nil))
    }
}
