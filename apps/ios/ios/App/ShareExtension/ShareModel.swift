import Foundation
import UIKit

// The share sheet's state (#1882): what is shared, the project, the comment, and where the sending stands. Nothing is
// said sent before the Core took the message; a failure keeps all that was typed and chosen.
@MainActor
final class ShareModel: ObservableObject {
    enum Phase: Equatable {
        case loading
        // No Core address or token on this phone: the app was never opened on its Core.
        case notLinked
        // The Core has no project with a companion (nor had, last time it was heard).
        case noProject
        case ready
        case sending(done: Int, total: Int)
        case sent(String)
    }

    @Published var phase: Phase = .loading
    @Published var items: [SharedItem] = []
    @Published var projects: [OmacCore.Project] = []
    @Published var project: OmacCore.Project?
    @Published var comment = ""
    // The last failure, shown above the sheet until the next try.
    @Published var failure: OmacCore.Failure?

    // One key for this message, kept for every retry: the Core sends it once.
    private let key = OmacCore.newKey()
    // Files already on the Core (by item), not uploaded again on a retry.
    private var uploaded: [UUID: String] = [:]
    var close: (_ sent: Bool) -> Void = { _ in }

    var tooLarge: [SharedItem] { items.filter { $0.file != nil && $0.size > OmacCore.uploadMax } }
    var files: [SharedItem] { items.filter { $0.file != nil } }
    var canSend: Bool {
        guard phase == .ready, project != nil, tooLarge.isEmpty else { return false }
        return !items.isEmpty || !comment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func start(_ context: NSExtensionContext?) async {
        guard OmacCore.credentials() != nil else { phase = .notLinked; return }
        items = await SharedItems.load(from: context)
        // The projects last heard first, at once; the Core's then.
        show(OmacCore.cachedProjects)
        await loadProjects()
    }

    // The projects from the Core. Out of reach, the cached list serves and the sheet says so at once, so no one types
    // for nothing; with no list at all, Retry asks again.
    func loadProjects() async {
        do {
            show(try await OmacCore.refreshProjects())
            failure = nil
            phase = projects.isEmpty ? .noProject : .ready
        } catch {
            failure = error as? OmacCore.Failure ?? .unreachable
            phase = failure == .notLinked ? .notLinked : .ready
        }
    }

    private func show(_ list: [OmacCore.Project]) {
        projects = list
        if project == nil || !list.contains(where: { $0.root == project?.root }) { project = OmacCore.proposed(list) }
        if !list.isEmpty { phase = .ready }
    }

    func remove(_ item: SharedItem) {
        items.removeAll { $0.id == item.id }
    }

    func send() async {
        guard canSend, let project else { return }
        failure = nil
        let files = self.files
        phase = .sending(done: 0, total: files.count)
        var message = OmacCore.Message(comment: comment.trimmingCharacters(in: .whitespacesAndNewlines))
        var texts: [String] = []
        for item in items {
            switch item.kind {
            case .text(let text): texts.append(text)
            case .link(let url, let title):
                if message.url.isEmpty {
                    message.url = url.absoluteString
                    message.title = title
                } else {
                    texts.append(url.absoluteString)
                }
            default: break
            }
        }
        message.text = texts.joined(separator: "\n\n")
        do {
            for (index, item) in files.enumerated() {
                if uploaded[item.id] == nil, let file = item.file {
                    uploaded[item.id] = try await OmacCore.upload(file, name: item.name, type: item.mime)
                }
                if case .image = item.kind {
                    message.files.append((uploaded[item.id] ?? "", true))
                } else {
                    message.files.append((uploaded[item.id] ?? "", false))
                }
                phase = .sending(done: index + 1, total: files.count)
            }
            try await OmacCore.send(message, to: project, key: key)
            phase = .sent(project.name)
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            close(true)
        } catch {
            failure = error as? OmacCore.Failure ?? .unreachable
            phase = failure == .notLinked ? .notLinked : .ready
            UINotificationFeedbackGenerator().notificationOccurred(.error)
        }
    }
}
