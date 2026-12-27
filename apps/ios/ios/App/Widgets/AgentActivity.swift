import ActivityKit
import SwiftUI
import WidgetKit

// An agent's live activity (#1834), drawn as the cockpit draws an agent (docs/DESIGN.md, the Void theme): its state's
// dot in colour (at work the accent, waiting on you warn, done good, stopped dim), the system font, the omac mark.
// Nothing technical: the project, the task, what the agent does now cut cleanly, and the time it has worked.

enum Look {
    static let ground = Color(red: 0x08 / 255, green: 0x09 / 255, blue: 0x0a / 255)
    static let ink = Color(red: 0xe8 / 255, green: 0xe9 / 255, blue: 0xec / 255)
    static let secondary = Color(red: 0x9b / 255, green: 0xa0 / 255, blue: 0xab / 255)
    static let accent = Color(red: 0x5b / 255, green: 0x8d / 255, blue: 0xef / 255)
    static let good = Color(red: 0x4c / 255, green: 0xb7 / 255, blue: 0x82 / 255)
    static let warn = Color(red: 0xe5 / 255, green: 0xa5 / 255, blue: 0x4b / 255)
    static let dim = Color(red: 0x85 / 255, green: 0x89 / 255, blue: 0x95 / 255)

    static func color(_ state: String) -> Color {
        switch state {
        case "working": return accent
        case "waiting": return warn
        case "done": return good
        default: return dim
        }
    }

    // What stands for the state where there is no room for its word: the time while it works, else a symbol.
    static func symbol(_ state: String) -> String {
        switch state {
        case "waiting": return "hand.raised.fill"
        case "done": return "checkmark"
        default: return "stop.fill"
        }
    }

    // A tap opens the card, as a notification's (App.swift hands omac://card to OmacPush).
    static func url(_ card: String) -> URL? {
        var parts = URLComponents()
        parts.scheme = "omac"
        parts.host = "card"
        parts.queryItems = [URLQueryItem(name: "c", value: card)]
        return card.isEmpty ? nil : parts.url
    }
}

// The omac mark: the accent tile and its arc, drawn rather than shipped as an image.
struct OmacMark: View {
    var size: CGFloat

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
                .fill(LinearGradient(colors: [Look.accent, Look.accent.opacity(0.82)], startPoint: .topLeading, endPoint: .bottomTrailing))
            Circle()
                .stroke(Look.ground, lineWidth: size * 0.18)
                .frame(width: size * 1.36, height: size * 1.36)
                .position(x: size, y: size)
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous))
        .accessibilityHidden(true)
    }
}

struct StateDot: View {
    var state: String
    var size: CGFloat = 8

    var body: some View {
        Circle()
            .fill(Look.color(state))
            .frame(width: size, height: size)
            .overlay(Circle().stroke(Look.color(state).opacity(0.25), lineWidth: state == "working" ? size * 0.5 : 0))
    }
}

// The time worked, counted here from `since`; an ended activity shows its state's symbol instead.
struct Elapsed: View {
    var content: AgentAttributes.ContentState

    var body: some View {
        if content.state == "working" {
            Text(timerInterval: Date(timeIntervalSince1970: content.since)...Date.distantFuture, countsDown: false)
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
        } else {
            Image(systemName: Look.symbol(content.state))
                .foregroundStyle(Look.color(content.state))
        }
    }
}

private func heading(_ attributes: AgentAttributes) -> String {
    [attributes.project, attributes.title].filter { !$0.isEmpty }.joined(separator: " · ")
}

private func shownLine(_ content: AgentAttributes.ContentState) -> String {
    content.line.isEmpty ? content.word : content.line
}

// The lock screen: everything, on the Void.
struct LockScreenView: View {
    let context: ActivityViewContext<AgentAttributes>

    var body: some View {
        let content = context.state
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                OmacMark(size: 18)
                Text(heading(context.attributes))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Look.ink)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 8)
                Elapsed(content: content)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Look.secondary)
                    .frame(maxWidth: 64, alignment: .trailing)
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StateDot(state: content.state)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                VStack(alignment: .leading, spacing: 2) {
                    Text(content.word)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Look.color(content.state))
                    if !content.line.isEmpty {
                        Text(content.line)
                            .font(.footnote)
                            .foregroundStyle(Look.secondary)
                            .lineLimit(2)
                            .truncationMode(.tail)
                    }
                }
            }
        }
        .padding(16)
    }
}

struct AgentActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentAttributes.self) { context in
            LockScreenView(context: context)
                .activityBackgroundTint(Look.ground)
                .activitySystemActionForegroundColor(Look.ink)
                .widgetURL(Look.url(context.attributes.card))
        } dynamicIsland: { context in
            let content = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        StateDot(state: content.state)
                        Text(content.word)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Look.color(content.state))
                            .lineLimit(1)
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Elapsed(content: content)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Look.secondary)
                        .frame(maxWidth: 56, alignment: .trailing)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(shownLine(content))
                            .font(.footnote)
                            .foregroundStyle(Look.ink)
                            .lineLimit(2)
                            .truncationMode(.tail)
                        Text(heading(context.attributes))
                            .font(.caption2)
                            .foregroundStyle(Look.secondary)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                StateDot(state: content.state)
            } compactTrailing: {
                Elapsed(content: content)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(Look.color(content.state))
                    .frame(maxWidth: 44)
            } minimal: {
                StateDot(state: content.state)
            }
            .widgetURL(Look.url(context.attributes.card))
            .keylineTint(Look.color(content.state))
        }
    }
}
