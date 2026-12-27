import Foundation
import Security

// The one native way to the Core (#1882), compiled by the app (notification buttons, live activity tokens, Siri) and by
// the share extension: where the Core is and this device's token, kept in the keychain both read; the projects one can
// send to and the last one used, kept in the App Group; a POST, a file upload, and a message to a project's companion.
//
// - The keychain item is the one the app kept before #1882 (service com.omasuite.omac.push): the app and the extension
//   share the access group `$(AppIdentifierPrefix)com.omasuite.omac` (their entitlements), which is the app's own
//   default group, so the item is read as it is, nothing to migrate and no new sign-in. Never in the App Group.
// - The Core composes the message (packages/cockpit/core/share.ts): what is shared is marked as from outside there, and
//   only the comment counts as the user's word.
enum OmacCore {
    static let appGroup = "group.com.omasuite.omac"
    private static let keychainService = "com.omasuite.omac.push"
    private static let projectsDefault = "omac.share.projects"
    private static let uploadMaxDefault = "omac.share.uploadMax"
    private static let lastProjectDefault = "omac.share.lastProject"

    // MARK: The keychain

    private static func query() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychainService, kSecAttrAccount as String: "cockpit"]
    }

    static func keep(origin: String, token: String) {
        if let kept = credentials(), kept.origin == origin, kept.token == token { return }
        forget()
        guard let data = try? JSONSerialization.data(withJSONObject: ["origin": origin, "token": token]) else { return }
        var item = query()
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    static func credentials() -> (origin: String, token: String)? {
        var item = query()
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: AnyObject?
        guard SecItemCopyMatching(item as CFDictionary, &found) == errSecSuccess, let data = found as? Data,
              let kept = try? JSONSerialization.jsonObject(with: data) as? [String: String],
              let origin = kept["origin"], let token = kept["token"] else { return nil }
        return (origin, token)
    }

    static func forget() {
        SecItemDelete(query() as CFDictionary)
    }

    // MARK: Requests

    enum Failure: Error, Equatable {
        // No Core address or token on this phone, or the Core no longer knows the token.
        case notLinked
        // The Core did not answer: Tailscale off, no network, the Core down.
        case unreachable
        // A file over the Core's limit (its name).
        case tooLarge(String)
        // The Core answered no, with its reason.
        case refused(String)
    }

    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 120
        configuration.waitsForConnectivity = false
        return URLSession(configuration: configuration)
    }()

    private static func makeRequest(_ path: String, method: String = "POST") throws -> URLRequest {
        guard let (origin, token) = credentials() else { throw Failure.notLinked }
        guard path.hasPrefix("/api/"), let url = URL(string: origin + path) else { throw Failure.refused("bad path \(path)") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    // What the Core said: its JSON when it took the request (2xx and not ok: false), else the failure.
    private static func answer(_ data: Data?, _ response: URLResponse?) throws -> [String: Any] {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let said = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any] ?? [:]
        if status == 401 { throw Failure.notLinked }
        guard (200..<300).contains(status), (said["ok"] as? Bool) != false else {
            throw Failure.refused(said["output"] as? String ?? said["error"] as? String ?? "HTTP \(status)")
        }
        return said
    }

    private static func failure(_ error: Error) -> Failure {
        if let failure = error as? Failure { return failure }
        return .unreachable
    }

    // A POST of BODY (JSON) to PATH under /api/ on the Core.
    static func post(_ path: String, body: Any) async throws -> [String: Any] {
        var request = try makeRequest(path)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        do {
            let (data, response) = try await session.data(for: request)
            return try answer(data, response)
        } catch {
            throw failure(error)
        }
    }

    // The same, for code that answers by callback (the notification buttons): whether it was taken, and what the Core said.
    static func call(_ path: String, body: Any, done: @escaping (Bool, [String: Any]?) -> Void) {
        Task {
            do {
                done(true, try await post(path, body: body))
            } catch {
                done(false, nil)
            }
        }
    }

    // A file given to the Core (POST /api/upload, raw body): the path the Core keeps it under, to name in a message.
    static func upload(_ file: URL, name: String, type: String) async throws -> String {
        let size = (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if size > uploadMax { throw Failure.tooLarge(name) }
        var components = URLComponents()
        components.queryItems = [URLQueryItem(name: "name", value: name)]
        var request = try makeRequest("/api/upload" + (components.percentEncodedQuery.map { "?" + $0 } ?? ""))
        request.setValue(type, forHTTPHeaderField: "Content-Type")
        do {
            let (data, response) = try await session.upload(for: request, fromFile: file)
            guard let path = try answer(data, response)["path"] as? String else { throw Failure.refused("no path") }
            return path
        } catch Failure.refused(let reason) where reason.contains("MB at most") {
            throw Failure.tooLarge(name)
        } catch {
            throw failure(error)
        }
    }

    // MARK: Projects

    struct Project: Codable, Hashable, Identifiable {
        var root: String
        var name: String
        // The project's colour slot in the cockpit (--project-N of app.css), nil without one.
        var color: Int?
        var id: String { root }
    }

    private static var shared: UserDefaults { UserDefaults(suiteName: appGroup) ?? .standard }

    // The projects last heard from the Core, for an extension or Siri without network.
    static var cachedProjects: [Project] {
        guard let data = shared.data(forKey: projectsDefault) else { return [] }
        return (try? JSONDecoder().decode([Project].self, from: data)) ?? []
    }

    // The largest file the Core takes (its UPLOAD_MAX), as it last said.
    static var uploadMax: Int {
        let kept = shared.integer(forKey: uploadMaxDefault)
        return kept > 0 ? kept : 15_000_000
    }

    static var lastProject: String? {
        get { shared.string(forKey: lastProjectDefault) }
        set { shared.set(newValue, forKey: lastProjectDefault) }
    }

    // The projects with a companion, from the Core, kept for next time.
    @discardableResult
    static func refreshProjects() async throws -> [Project] {
        let request = try makeRequest("/api/share/projects", method: "GET")
        let said: [String: Any]
        do {
            let (data, response) = try await session.data(for: request)
            said = try answer(data, response)
        } catch {
            throw failure(error)
        }
        let rows = said["projects"] as? [[String: Any]] ?? []
        let projects = rows.compactMap { row -> Project? in
            guard let root = row["root"] as? String, let name = row["name"] as? String else { return nil }
            return Project(root: root, name: name, color: (row["color"] as? NSNumber)?.intValue)
        }
        if let data = try? JSONEncoder().encode(projects) { shared.set(data, forKey: projectsDefault) }
        if let max = (said["uploadMax"] as? NSNumber)?.intValue, max > 0 { shared.set(max, forKey: uploadMaxDefault) }
        return projects
    }

    // The project offered first: the last one used if it still has a companion, else the first.
    static func proposed(_ projects: [Project]) -> Project? {
        projects.first(where: { $0.root == lastProject }) ?? projects.first
    }

    // MARK: Sending

    // What goes to a companion: the user's comment, and what was shared from another app.
    struct Message {
        var comment = ""
        var text = ""
        var url = ""
        var title = ""
        // The files' paths on the Core, once uploaded, each with whether it is an image.
        var files: [(path: String, image: Bool)] = []
    }

    // A message to the companion of PROJECT, once under KEY (a retry with the same key is not a second message).
    static func send(_ message: Message, to project: Project, key: String) async throws {
        var body: [String: Any] = ["key": key, "root": project.root]
        if !message.comment.isEmpty { body["comment"] = message.comment }
        if !message.text.isEmpty { body["text"] = message.text }
        if !message.url.isEmpty { body["url"] = message.url }
        if !message.title.isEmpty { body["title"] = message.title }
        if !message.files.isEmpty { body["files"] = message.files.map { ["path": $0.path, "image": $0.image] } }
        _ = try await post("/api/share", body: body)
        lastProject = project.root
    }

    // A message key the Core accepts (8 to 64 letters, digits, - or _).
    static func newKey() -> String {
        "ios-" + UUID().uuidString
    }
}
