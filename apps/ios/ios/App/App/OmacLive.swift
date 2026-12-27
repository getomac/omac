import ActivityKit
import Foundation
import UIKit

// The agents' live activities (#1834), drawn by the Widgets extension, started, updated and ended by the Core in APNs
// (packages/cockpit/core/apnsLive.ts). The app only hands over tokens, from Swift since the page does not run when iOS
// wakes the app for them:
// - iOS's push-to-start token (iOS 17.2 and later), at the switch and at each rotation (/api/push/apns/live);
// - the token of each activity iOS started (/api/push/apns/live/token); one the Core does not know is ended here.
// Both are sent again until the Core has them (#1990): a phone just woken often has no network yet (Tailscale). What is
// still not received when iOS suspends the app goes on when it runs again, and starts over each time the app is opened.
// An agent shows one activity: when a new one appears, its older ones leave, a finished one still on screen included.
// The page asks through OmacPush's handler: live-state, live-enable, live-disable (packages/cockpit/web/src/nativePush.ts).
final class OmacLive {
    static let shared = OmacLive()

    private static let onDefault = "omac.live.on"
    private static let startTokenWait: UInt64 = 15_000_000_000
    // Seconds before each try to hand over a token.
    private static let tries: [UInt64] = [0, 1, 2, 4, 8, 16, 30, 30]

    @MainActor private var watching = Set<String>()
    // The activities whose token is being handed over, and the token the Core has of each.
    @MainActor private var handing = Set<String>()
    @MainActor private var received: [String: String] = [:]
    @MainActor private var startToken: String?
    @MainActor private var startReceived: String?
    @MainActor private var handingStart = false

    var isOn: Bool { UserDefaults.standard.bool(forKey: Self.onDefault) }

    // MARK: Launch

    // From AppDelegate: the tokens to hand over, whether the app was opened or woken by iOS for an activity.
    func start() {
        guard #available(iOS 16.2, *) else { return }
        Task { await self.watchActivities() }
        if #available(iOS 17.2, *) {
            Task { @MainActor in
                for await data in Activity<AgentAttributes>.pushToStartTokenUpdates {
                    self.startToken = Self.hex(data)
                    Task { await self.handOverStart() }
                }
            }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in OmacLive.shared.opened() }
        }
    }

    // The app in front: what the Core has not received yet is handed over again.
    @available(iOS 16.2, *)
    @MainActor
    private func opened() {
        for activity in Activity<AgentAttributes>.activities {
            watch(activity)
            Task { await self.handOver(activity) }
        }
        if #available(iOS 17.2, *) { Task { await self.handOverStart() } }
    }

    @available(iOS 16.2, *)
    @MainActor
    private func watchActivities() async {
        for activity in Activity<AgentAttributes>.activities { watch(activity) }
        for await activity in Activity<AgentAttributes>.activityUpdates { watch(activity) }
    }

    @available(iOS 16.2, *)
    @MainActor
    private func watch(_ activity: Activity<AgentAttributes>) {
        guard watching.insert(activity.id).inserted else { return }
        endOlder(than: activity)
        Task {
            await self.handOver(activity)
            for await _ in activity.pushTokenUpdates { await self.handOver(activity) }
        }
    }

    // One activity per agent: those the Core started before the agent's latest one leave the screen.
    @available(iOS 16.2, *)
    @MainActor
    private func endOlder(than activity: Activity<AgentAttributes>) {
        let same = Activity<AgentAttributes>.activities.filter { $0.attributes.agent == activity.attributes.agent }
        let latest = same.reduce(activity.attributes.started ?? 0) { max($0, $1.attributes.started ?? 0) }
        for old in same where (old.attributes.started ?? 0) < latest {
            Task { await old.end(nil, dismissalPolicy: .immediate) }
        }
    }

    // MARK: The tokens

    // ACTIVITY's token to the Core until it has it. Not that of one already over: the Core forgot it, and would have it
    // leave the screen at once instead of saying a while how the work ended.
    @available(iOS 16.2, *)
    @MainActor
    private func handOver(_ activity: Activity<AgentAttributes>) async {
        guard handing.insert(activity.id).inserted else { return }
        await untilDone {
            guard activity.activityState == .active || activity.activityState == .stale, let data = activity.pushToken else { return true }
            let token = Self.hex(data)
            if self.received[activity.id] == token { return true }
            var body: [String: Any] = ["agent": activity.attributes.agent, "activity": token]
            if let started = activity.attributes.started { body["started"] = started }
            guard let said = await self.call(body, to: "/api/push/apns/live/token") else { return false }
            self.received[activity.id] = token
            if said["known"] as? Bool == false {
                await activity.end(nil, dismissalPolicy: .immediate)
                return true
            }
            // iOS may have given another token meanwhile.
            return activity.pushToken.map { Self.hex($0) == token } ?? true
        }
        handing.remove(activity.id)
    }

    // iOS's push-to-start token to the Core until it has it, while the switch is on.
    @available(iOS 17.2, *)
    @MainActor
    private func handOverStart() async {
        guard !handingStart else { return }
        handingStart = true
        await untilDone {
            guard self.isOn, let token = self.startToken ?? Activity<AgentAttributes>.pushToStartToken.map({ Self.hex($0) }),
                  token != self.startReceived else { return true }
            guard await self.call(["on": true, "start": token], to: "/api/push/apns/live") != nil else { return false }
            self.startReceived = token
            return self.startToken == nil || self.startToken == token
        }
        handingStart = false
    }

    // TRY until it says it is done, waiting longer each time, with the time iOS gives an app in the background.
    @MainActor
    private func untilDone(_ attempt: @MainActor () async -> Bool) async {
        var task: UIBackgroundTaskIdentifier = .invalid
        task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task) }
        for seconds in Self.tries {
            if seconds > 0 { try? await Task.sleep(nanoseconds: seconds * 1_000_000_000) }
            if await attempt() { break }
        }
        UIApplication.shared.endBackgroundTask(task)
    }

    // MARK: The page

    // live-state, live-enable, live-disable; false for another verb.
    func handle(_ verb: String, answer: @escaping ([String: Any]) -> Void) -> Bool {
        switch verb {
        case "live-state":
            answer(state())
        case "live-enable":
            enable(answer)
        case "live-disable":
            UserDefaults.standard.set(false, forKey: Self.onDefault)
            endAll()
            answer(["ok": true])
        default:
            return false
        }
        return true
    }

    // Whether this iOS can start an activity from a push (17.2), whether Settings › omac allows live activities, and
    // the switch.
    private func state() -> [String: Any] {
        var supported = false
        var allowed = false
        if #available(iOS 17.2, *) {
            supported = true
            allowed = ActivityAuthorizationInfo().areActivitiesEnabled
        }
        return ["supported": supported, "allowed": allowed, "on": isOn && supported && allowed]
    }

    // Turned on: iOS's push-to-start token, which the page gives the Core.
    private func enable(_ answer: @escaping ([String: Any]) -> Void) {
        guard #available(iOS 17.2, *) else { return answer(["supported": false]) }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return answer(["supported": true, "allowed": false]) }
        Task {
            let token = await Self.firstStartToken()
            guard let token else { return answer(["supported": true, "allowed": true, "error": "iOS gave no live activity token"]) }
            UserDefaults.standard.set(true, forKey: Self.onDefault)
            answer(["supported": true, "allowed": true, "on": true, "start": token])
        }
    }

    @available(iOS 17.2, *)
    private static func firstStartToken() async -> String? {
        if let data = Activity<AgentAttributes>.pushToStartToken { return hex(data) }
        return await withTaskGroup(of: String?.self) { group in
            group.addTask {
                for await data in Activity<AgentAttributes>.pushToStartTokenUpdates { return hex(data) }
                return nil
            }
            group.addTask {
                try? await Task.sleep(nanoseconds: startTokenWait)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }

    private func endAll() {
        guard #available(iOS 16.2, *) else { return }
        Task {
            for activity in Activity<AgentAttributes>.activities { await activity.end(nil, dismissalPolicy: .immediate) }
        }
    }

    // MARK: The Core

    // BODY with this device's APNs token, to PATH on the Core the page registered; its answer, nil when it failed.
    private func call(_ body: [String: Any], to path: String) async -> [String: Any]? {
        guard let device = OmacPush.deviceToken() else { return nil }
        var sent = body
        sent["token"] = device
        return await withCheckedContinuation { done in
            OmacPush.shared.call(path, body: sent) { ok, said in done.resume(returning: ok ? said ?? [:] : nil) }
        }
    }

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }
}
