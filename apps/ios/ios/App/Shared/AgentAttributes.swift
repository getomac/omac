import ActivityKit
import Foundation

// An agent's live activity (#1834), the same type in the app (which reads its token) and in the Widgets extension
// (which draws it). The Core starts it by APNs (packages/cockpit/core/apnsLive.ts, `attributes-type: AgentAttributes`)
// with these attributes and updates its content state: the field names are the JSON's.
@available(iOS 16.1, *)
struct AgentAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        // working, waiting (on the user), done or stopped; `word` says it in the user's language.
        var state: String
        var word: String
        // What the agent does now, as the cockpit's « now » line; empty while it only thinks.
        var line: String
        // When its turn began, in seconds since 1970: the time worked is counted on the iPhone.
        var since: Double
    }

    // The agent's name, which the app gives back with the activity's token; never shown.
    var agent: String
    var project: String
    var title: String
    // The card a tap opens, as a notification's.
    var card: String
    // When the Core started it, in seconds since 1970: which start of the agent this is (#1990). Given back with the
    // activity's token; nil from a Core that does not say it.
    var started: Double?
}
