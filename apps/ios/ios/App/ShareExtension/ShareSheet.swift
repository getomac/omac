import SwiftUI

// The share sheet (#1882), drawn as its mockups: omac's Void theme (docs/DESIGN.md, Palette), native controls. Two gestures when
// the project offered is the right one: omac in the Share menu, then Send.
enum Palette {
    static let ground = Color(hex: 0x0b0c0e)
    static let surface = Color(hex: 0x131418)
    static let surfaceAlt = Color(hex: 0x1a1c21)
    static let hover = Color(hex: 0x1f2228)
    static let line = Color(hex: 0xe8e9ec).opacity(0.06)
    static let lineStrong = Color(hex: 0xe8e9ec).opacity(0.12)
    static let ink = Color(hex: 0xe8e9ec)
    static let quoted = Color(hex: 0xc9ccd3)
    static let secondary = Color(hex: 0x9ba0ab)
    static let dim = Color(hex: 0x858995)
    static let accent = Color(hex: 0x5b8def)
    static let accentText = Color(hex: 0x8fb0f5)
    static let good = Color(hex: 0x4cb782)
    static let goodText = Color(hex: 0x6fcb9c)
    static let warn = Color(hex: 0xe5a54b)
    static let warnText = Color(hex: 0xf0bd6f)
    static let bad = Color(hex: 0xe5655e)
    static let badText = Color(hex: 0xee8a84)
    // The cockpit's --project-0 to --project-14 (app.css, Void).
    static let projects: [UInt32] = [0x4f8cff, 0xa46bff, 0x34d17a, 0xffc53d, 0x22c7f0, 0xff5577, 0xff8a3d, 0x2ee6c4,
                                     0xf05fd0, 0xa6e34a, 0xff5a4e, 0x7469ff, 0xff4fb4, 0x3ddc68, 0xffa726]

    static func project(_ slot: Int?) -> Color {
        guard let slot else { return dim }
        return Color(hex: projects[((slot % projects.count) + projects.count) % projects.count])
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255, blue: Double(hex & 0xff) / 255)
    }
}

struct ShareSheet: View {
    @ObservedObject var model: ShareModel
    @FocusState private var commenting: Bool

    var body: some View {
        VStack(spacing: 0) {
            switch model.phase {
            case .sent(let name):
                sent(name)
            case .notLinked:
                header(cancel: "Close")
                empty(symbol: "link", title: "omac is not linked to your Core yet",
                      text: "Open the omac app once, connected to your Core: the Share menu and Siri use it from then on.")
            case .noProject:
                header(cancel: "Close")
                empty(symbol: "square.dashed", title: "No project",
                      text: "This Core has no project with a companion yet. Create one in the cockpit, then share again.")
            case .loading:
                header(cancel: "Cancel")
                ProgressView().tint(Palette.secondary).frame(maxWidth: .infinity, minHeight: 220)
            case .ready, .sending:
                header(cancel: "Cancel")
                form
            }
        }
        .background(Palette.ground)
        .preferredColorScheme(.dark)
        .tint(Palette.accent)
    }

    private var busy: Bool {
        if case .sending = model.phase { return true }
        return false
    }

    private func header(cancel: LocalizedStringKey) -> some View {
        HStack {
            Button(cancel) { model.close(false) }
                .foregroundStyle(Palette.accentText)
                .disabled(busy)
                .opacity(busy ? 0.5 : 1)
            Spacer()
            HStack(spacing: 7) {
                if let mark = UIImage(named: "mark") {
                    Image(uiImage: mark).resizable().frame(width: 20, height: 20).clipShape(RoundedRectangle(cornerRadius: 6))
                }
                Text(verbatim: "omac").font(.headline)
            }
            Spacer()
            Color.clear.frame(width: 60, height: 1)
        }
        .foregroundStyle(Palette.ink)
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 10)
    }

    private var form: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let failure = model.failure { banner(failure) }
                    if !model.items.isEmpty { shared }
                    projectPicker
                    TextField("Add a comment (optional)", text: $model.comment, axis: .vertical)
                        .lineLimit(2...6)
                        .focused($commenting)
                        .foregroundStyle(Palette.ink)
                        .padding(12)
                        .frame(minHeight: 64, alignment: .topLeading)
                        .background(card)
                }
                .padding(.horizontal, 16)
                .disabled(busy)
                .opacity(busy ? 0.5 : 1)
            }
            .scrollDismissesKeyboard(.interactively)
            footer
        }
    }

    private var card: some View {
        RoundedRectangle(cornerRadius: 12).fill(Palette.surface).overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.line))
    }

    private func label(_ text: Text) -> some View {
        text.font(.caption2.weight(.semibold)).textCase(.uppercase).tracking(0.8).foregroundStyle(Palette.dim)
    }

    // MARK: What is shared

    private var shared: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                if model.files.count > 1 {
                    label(Text("Shared · \(model.files.count) files"))
                } else {
                    label(Text("Shared"))
                }
                Spacer()
                Text("from outside")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Palette.warnText)
                    .padding(.horizontal, 8).padding(.vertical, 2)
                    .background(Capsule().fill(Palette.warn.opacity(0.12)))
            }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(model.items.filter { $0.file == nil }.enumerated()), id: \.element.id) { _, item in
                    preview(item)
                }
                let images = model.items.filter { if case .image = $0.kind { return true } else { return false } }
                if !images.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) { ForEach(images) { thumbnail($0) } }.padding(10)
                    }
                }
                ForEach(model.items.filter { if case .file = $0.kind { return true } else { return false } }) { fileRow($0) }
            }
            .background(card)
        }
    }

    @ViewBuilder
    private func preview(_ item: SharedItem) -> some View {
        switch item.kind {
        case .text(let text):
            HStack(spacing: 0) {
                Rectangle().fill(Palette.lineStrong).frame(width: 3)
                Text(text).font(.subheadline).foregroundStyle(Palette.quoted).lineLimit(4).padding(12)
                Spacer(minLength: 0)
            }
        case .link(let url, let title):
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 8).fill(Palette.surfaceAlt).frame(width: 44, height: 44)
                    .overlay(Image(systemName: "link").foregroundStyle(Palette.secondary))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title.isEmpty ? url.absoluteString : title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(2)
                    Text(url.host ?? url.absoluteString).font(.caption).foregroundStyle(Palette.dim).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(10)
        default:
            EmptyView()
        }
    }

    private func thumbnail(_ item: SharedItem) -> some View {
        ZStack(alignment: .topTrailing) {
            Group {
                if let file = item.file, let image = UIImage(contentsOfFile: file.path)?.preparingThumbnail(of: CGSize(width: 140, height: 140)) {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    Palette.surfaceAlt
                }
            }
            .frame(width: 58, height: 58)
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(item.size > OmacCore.uploadMax ? Palette.bad : .clear, lineWidth: 2))
            remove(item).offset(x: 5, y: -5)
        }
    }

    private func fileRow(_ item: SharedItem) -> some View {
        let tooLarge = item.size > OmacCore.uploadMax
        let ext = (item.file?.pathExtension ?? "").uppercased()
        return HStack(spacing: 10) {
            Text(verbatim: ext.isEmpty ? "FILE" : String(ext.prefix(4)))
                .font(.system(size: 9, weight: .heavy))
                .foregroundStyle(ext == "PDF" ? Palette.badText : Palette.accentText)
                .frame(width: 30, height: 36, alignment: .bottom)
                .padding(.bottom, 4)
                .background(RoundedRectangle(cornerRadius: 5).fill(Palette.surfaceAlt))
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
                Group {
                    if tooLarge {
                        Text("\(size(item.size)) · too large")
                    } else {
                        Text(verbatim: size(item.size))
                    }
                }
                .font(.caption)
                .foregroundStyle(tooLarge ? Palette.badText : Palette.dim)
            }
            Spacer(minLength: 0)
            remove(item)
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .overlay(alignment: .top) { Rectangle().fill(Palette.line).frame(height: 1) }
    }

    private func remove(_ item: SharedItem) -> some View {
        Button { withAnimation(.easeOut(duration: 0.2)) { model.remove(item) } } label: {
            Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Palette.secondary)
                .frame(width: 22, height: 22).background(Circle().fill(Palette.hover))
        }
        .accessibilityLabel(Text("Remove \(item.name)"))
    }

    private func size(_ bytes: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    // MARK: The project

    private var projectPicker: some View {
        VStack(alignment: .leading, spacing: 6) {
            label(Text("Project"))
            Menu {
                Picker("Project", selection: Binding(get: { model.project?.root ?? "" },
                                                     set: { root in model.project = model.projects.first { $0.root == root } })) {
                    ForEach(model.projects) { project in Text(project.name).tag(project.root) }
                }
            } label: {
                HStack(spacing: 10) {
                    RoundedRectangle(cornerRadius: 3).fill(Palette.project(model.project?.color)).frame(width: 10, height: 10)
                    Text(model.project?.name ?? String(localized: "No project")).font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
                    Spacer()
                    if model.project != nil, model.project?.root == OmacCore.lastProject {
                        Text("last used").font(.caption).foregroundStyle(Palette.dim)
                    }
                    Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(Palette.dim)
                }
                .padding(.horizontal, 12)
                .frame(height: 46)
                .background(card)
            }
            .disabled(model.projects.count < 2)
        }
    }

    // MARK: States

    private func banner(_ failure: OmacCore.Failure) -> some View {
        let (title, text, color, tint): (LocalizedStringKey, String, Color, Color) = {
            switch failure {
            case .unreachable:
                return ("Core unreachable", String(localized: "Is Tailscale connected? Nothing was sent; your text is kept."), Palette.badText, Palette.bad)
            case .tooLarge(let name):
                return ("File too large", String(localized: "\(name) is over the Core's limit. Remove it to send the rest."), Palette.warnText, Palette.warn)
            case .notLinked:
                return ("Not linked", String(localized: "Open the omac app once, connected to your Core."), Palette.badText, Palette.bad)
            case .refused(let reason):
                return ("Not sent", reason, Palette.badText, Palette.bad)
            }
        }()
        return HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.circle.fill").foregroundStyle(tint)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                Text(text).font(.footnote).foregroundStyle(color)
            }
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12).fill(tint.opacity(0.12)))
    }

    private var footer: some View {
        VStack(spacing: 8) {
            if !model.tooLarge.isEmpty {
                Text("The Core takes \(size(OmacCore.uploadMax)) at most per file.").font(.footnote).foregroundStyle(Palette.warnText)
            }
            Button {
                commenting = false
                Task {
                    if model.projects.isEmpty { await model.loadProjects() } else { await model.send() }
                }
            } label: {
                HStack(spacing: 8) {
                    if case .sending(let done, let total) = model.phase {
                        ProgressView().tint(.white)
                        if total > 0 { Text("Sending… \(done) / \(total) files") } else { Text("Sending…") }
                    } else if model.projects.isEmpty || retrying {
                        Text("Retry")
                    } else {
                        Text("Send to \(model.project?.name ?? "")")
                    }
                }
                .font(.body.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 50)
                .foregroundStyle(enabled ? Color.white : Palette.dim)
                .background(RoundedRectangle(cornerRadius: 14).fill(enabled ? AnyShapeStyle(LinearGradient(colors: [Color(hex: 0x6a99f2), Color(hex: 0x4a7ee6)], startPoint: .topLeading, endPoint: .bottomTrailing)) : AnyShapeStyle(Palette.surfaceAlt)))
            }
            .disabled(!enabled)
            if case .sending(let done, let total) = model.phase, total > 0 {
                ProgressView(value: Double(done), total: Double(total)).tint(Palette.accent)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 20)
    }

    // After a failure the same message is sent again, under the same key.
    private var retrying: Bool {
        switch model.failure {
        case .unreachable, .refused: return true
        default: return false
        }
    }

    private var enabled: Bool {
        if busy { return false }
        return model.projects.isEmpty || model.canSend
    }

    private func empty(symbol: String, title: LocalizedStringKey, text: LocalizedStringKey) -> some View {
        VStack(spacing: 10) {
            Image(systemName: symbol).font(.title2).foregroundStyle(Palette.dim)
                .frame(width: 48, height: 48).background(RoundedRectangle(cornerRadius: 14).fill(Palette.surface))
            Text(title).font(.headline).foregroundStyle(Palette.ink).multilineTextAlignment(.center)
            Text(text).font(.subheadline).foregroundStyle(Palette.secondary).multilineTextAlignment(.center)
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 32)
        .frame(maxWidth: .infinity)
    }

    private func sent(_ name: String) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "checkmark").font(.title.weight(.bold)).foregroundStyle(Palette.goodText)
                .frame(width: 56, height: 56).background(Circle().fill(Palette.good.opacity(0.14)))
            Text("Sent to \(name)").font(.title3.weight(.semibold)).foregroundStyle(Palette.ink)
            Text("The companion's answer will come as a notification.").font(.subheadline).foregroundStyle(Palette.secondary)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 44)
        .frame(maxWidth: .infinity)
    }
}
