import UserNotifications

// The buttons of an omac notification (#1830): the Core puts them in it (`omac.actions`, packages/cockpit/core/apns.ts),
// each title its own (an agent's options), so their category is registered here, before iOS shows it. Merged into the
// app's categories, 30 kept at most. Without actions, or if this fails, the notification shows without buttons and a
// tap opens its card.
final class NotificationService: UNNotificationServiceExtension {
    private static let categoriesMax = 30
    // How long iOS is given to take the new category before the notification that names it is shown.
    private static let settleSeconds = 0.3

    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else { return contentHandler(request.content) }
        self.content = content
        let category = content.categoryIdentifier
        let given = (content.userInfo["omac"] as? [String: Any])?["actions"] as? [[String: Any]] ?? []
        let actions = given.compactMap(Self.action)
        guard !category.isEmpty, !actions.isEmpty else { return finish() }
        let center = UNUserNotificationCenter.current()
        center.getNotificationCategories { known in
            var kept = known.filter { $0.identifier != category }
            while kept.count >= Self.categoriesMax, let oldest = kept.first { kept.remove(oldest) }
            kept.insert(UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: [], options: []))
            center.setNotificationCategories(kept)
            DispatchQueue.global().asyncAfter(deadline: .now() + Self.settleSeconds) { self.finish() }
        }
    }

    override func serviceExtensionTimeWillExpire() {
        finish()
    }

    private func finish() {
        guard let handler = contentHandler, let content else { return }
        contentHandler = nil
        handler(content)
    }

    // One button: in the background (the app sends it, OmacPush.swift), the device unlocked first for an Accept,
    // red for a Refuse, a text field for a Reply.
    private static func action(_ given: [String: Any]) -> UNNotificationAction? {
        guard let id = given["id"] as? String, let title = given["title"] as? String, !title.isEmpty else { return nil }
        var options: UNNotificationActionOptions = []
        if given["auth"] as? Bool == true { options.insert(.authenticationRequired) }
        if given["destructive"] as? Bool == true { options.insert(.destructive) }
        if let input = given["input"] as? [String: Any] {
            return UNTextInputNotificationAction(identifier: id, title: title, options: options,
                                                 textInputButtonTitle: input["button"] as? String ?? title,
                                                 textInputPlaceholder: input["placeholder"] as? String ?? "")
        }
        return UNNotificationAction(identifier: id, title: title, options: options)
    }
}
