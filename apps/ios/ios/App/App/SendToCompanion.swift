import AppIntents
import Foundation

// « Send to a companion » (#1882): a message to a project's companion by Siri, the Shortcuts app or the Action button,
// without opening the app. Siri asks for what is missing (the project, then the message dictated) and answers « Sent to
// Acme Mobile » only once the Core took it; a failure is said as one. The projects come from the Core (OmacCore), kept on the
// phone for when it is out of reach. The companion's answer comes by the notifications already in place.

struct ProjectEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
    static var defaultQuery = ProjectQuery()

    // The project's root on the Core.
    var id: String
    var name: String

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

    init(_ project: OmacCore.Project) {
        id = project.root
        name = project.name
    }
}

struct ProjectQuery: EntityStringQuery {
    // The Core's list when it answers, else the one kept.
    private func projects() async -> [OmacCore.Project] {
        (try? await OmacCore.refreshProjects()) ?? OmacCore.cachedProjects
    }

    func entities(for identifiers: [String]) async throws -> [ProjectEntity] {
        let known = OmacCore.cachedProjects
        return identifiers.compactMap { id in known.first { $0.root == id }.map(ProjectEntity.init) }
    }

    func entities(matching string: String) async throws -> [ProjectEntity] {
        let wanted = string.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        return await projects().filter {
            $0.name.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).contains(wanted)
        }.map(ProjectEntity.init)
    }

    // The last project used first.
    func suggestedEntities() async throws -> [ProjectEntity] {
        let list = await projects()
        let last = OmacCore.lastProject
        return (list.filter { $0.root == last } + list.filter { $0.root != last }).map(ProjectEntity.init)
    }
}

struct SendFailure: Error, CustomLocalizedStringResourceConvertible {
    let localizedStringResource: LocalizedStringResource

    init(_ failure: OmacCore.Failure) {
        switch failure {
        case .notLinked: localizedStringResource = "Not sent: open the omac app once, connected to your Core."
        case .unreachable: localizedStringResource = "Not sent: the Core is unreachable. Is Tailscale connected?"
        case .tooLarge: localizedStringResource = "Not sent: too large for the Core."
        case .refused(let reason): localizedStringResource = "Not sent: \(reason)"
        }
    }
}

struct SendToCompanionIntent: AppIntent {
    static var title: LocalizedStringResource = "Send to a companion"
    static var description = IntentDescription("Sends a message to a project's companion in omac, without opening the app.")
    static var openAppWhenRun = false

    @Parameter(title: "Project", requestValueDialog: "Which project?")
    var project: ProjectEntity

    @Parameter(title: "Message", requestValueDialog: "What message?")
    var message: String

    static var parameterSummary: some ParameterSummary {
        Summary("Send \(\.$message) to \(\.$project)")
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw $message.needsValueError("What message?") }
        do {
            try await OmacCore.send(OmacCore.Message(comment: text), to: OmacCore.Project(root: project.id, name: project.name), key: OmacCore.newKey())
        } catch {
            throw SendFailure(error as? OmacCore.Failure ?? .unreachable)
        }
        return .result(dialog: "Sent to \(project.name)")
    }
}

// The phrases Siri knows (each says the app's name); French ones in fr.lproj/AppShortcuts.strings.
struct OmacShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: SendToCompanionIntent(),
            phrases: [
                "Send to a companion in \(.applicationName)",
                "Message my \(.applicationName) companion",
                "Write to my companion in \(.applicationName)",
                "Send to \(\.$project) with \(.applicationName)",
            ],
            // Bare literals, which Xcode requires here; for iOS 16 the compiler takes the initializer with optionals.
            shortTitle: "Send to a companion",
            systemImageName: "paperplane"
        )
    }
}

enum OmacSiri {
    // The projects Siri offers, from the Core once the page gave where it is (OmacPush, credentials).
    static func refresh() {
        Task {
            _ = try? await OmacCore.refreshProjects()
            OmacShortcuts.updateAppShortcutParameters()
        }
    }
}
