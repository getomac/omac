import AppKit
import JavaScriptCore
import WebKit

/// One window, one web view: the app's page (Resources/installer.html) while first-run.sh works or asks which omac to
/// open, then the cockpit, this Mac's or a distant omac's. Where a link opens is Resources/links.js's decision: the
/// cockpit's own links stay in the window, any other page opens in the default browser, never with the token.
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation, WKNavigationDelegate,
  WKUIDelegate, WKScriptMessageHandler {
  private var window: NSWindow!
  private var webView: WKWebView!
  private var firstRun: FirstRun!
  private var pageReady = false
  private var waiting: [String] = []
  private var runningStep = "tools"
  private var failed = false
  private var cockpitURL: URL?
  /// first-run.sh's argument for this window ("local", "change", or none), kept for Retry.
  private var launchArguments: [String] = []
  /// The distant omac's origin while the window opens or shows it; nil for this Mac's.
  private var distantOrigin: String?
  private var distantRemembered = false
  /// The distant omac's first load, held until the page that says so is drawn.
  private var pendingLoad: URLRequest?
  /// first-run.sh asked which omac to open, or named the distant one: its end is no failure.
  private var answered = false
  /// The hidden web views of window.open() calls that start on about:blank, until their first real address.
  private var popups: [PopupCatcher] = []
  private lazy var scripts: JSContext? = {
    let context = JSContext()
    for file in ["links.js", "messages.js"] {
      let script = try? String(contentsOf: resources.appendingPathComponent(file), encoding: .utf8)
      context?.evaluateScript(script ?? "")
    }
    return context
  }()
  private var links: JSValue? { scripts?.objectForKeyedSubscript("OmacLinks") }
  private lazy var downloads = Downloads { [weak self] name in self?.downloadFailed(name) }
  /// This Mac's own names (marie-mbp.local…), on top of 127.0.0.1 and localhost.
  private lazy var localHosts: [String] = [ProcessInfo.processInfo.hostName]

  private let void = NSColor(srgbRed: 0x0b / 255, green: 0x0c / 255, blue: 0x0e / 255, alpha: 1)
  private var resources: URL { Bundle.main.resourceURL! }
  private var firstRunScript: URL { resources.appendingPathComponent("first-run.sh") }
  private var logURL: URL {
    FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/omac/install.log")
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.mainMenu = makeMenu()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.userContentController.add(WeakHandler(self), name: "omac")
    webView = WKWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.setValue(false, forKey: "drawsBackground")
    webView.underPageBackgroundColor = void

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1100, height: 760),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    window.title = "omac"
    window.minSize = NSSize(width: 720, height: 520)
    window.backgroundColor = void
    window.appearance = NSAppearance(named: .darkAqua)
    window.contentView = webView
    window.center()
    window.setFrameAutosaveName("omac")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)

    firstRun = FirstRun(onLine: { [weak self] line in self?.received(line) },
                        onExit: { [weak self] status in self?.finished(status) })
    showInstaller()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  func applicationWillTerminate(_ notification: Notification) { firstRun?.stop() }

  // MARK: The installation

  private func showInstaller(_ arguments: [String] = []) {
    launchArguments = arguments
    failed = false
    answered = false
    distantOrigin = nil
    runningStep = "tools"
    cockpitURL = nil
    showPage([])
    firstRun.start(script: firstRunScript, arguments: arguments)
  }

  /// The app's own page, drawn from LINES once it is loaded.
  private func showPage(_ lines: [String]) {
    pageReady = false
    pendingLoad = nil
    waiting = lines
    webView.loadFileURL(resources.appendingPathComponent("installer.html"), allowingReadAccessTo: resources)
  }

  private func received(_ line: String) {
    if line.hasPrefix("::step "), line.hasSuffix(" running") {
      runningStep = String(line.dropFirst("::step ".count).prefix { $0 != " " })
    } else if line.hasPrefix("::fail ") {
      failed = true
    } else if line == "::password" || line == "::password retry" {
      askPassword(retry: line.hasSuffix("retry"))
    } else if line.hasPrefix("::url "), let url = URL(string: String(line.dropFirst("::url ".count))) {
      cockpitURL = url
    } else if line.hasPrefix("::choose ") {
      answered = true
    } else if line.hasPrefix("::open ") {
      answered = true
      let origin = String(line.dropFirst("::open ".count))
      toPage(line)
      return openDistant(origin: origin, address: origin + "/", remembered: true)
    }
    toPage(line)
  }

  /// The cockpit once first-run.sh gave its address (the page shows every step done for a moment first); a script
  /// that stopped without saying why fails the step it was on.
  private func finished(_ status: Int32) {
    if answered { return }
    if let cockpitURL {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
        self?.webView.load(URLRequest(url: cockpitURL))
      }
    } else if !failed {
      toPage("::fail \(runningStep) unknown")
    }
  }

  // MARK: A distant omac

  /// ADDRESS, ORIGIN's page with the pairing link's token when there is one: held in memory only, the cockpit keeps its
  /// own session in the web view's storage as in a browser.
  private func openDistant(origin: String, address: String, remembered: Bool) {
    guard let url = URL(string: address) else { return toPage("::unreachable") }
    distantOrigin = origin
    distantRemembered = remembered
    cockpitURL = url
    let request = URLRequest(url: url, timeoutInterval: 15)
    if pageReady { webView.load(request) } else { pendingLoad = request }
  }

  private func distantUnreachable() {
    guard let distantOrigin else { return }
    showPage(["::open \(distantOrigin)", "::unreachable"])
  }

  /// Kept for the next launches once its page came, so that a wrong address never replaces the one that works.
  private func rememberDistant() {
    guard let distantOrigin, !distantRemembered else { return }
    distantRemembered = true
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/bash")
    process.arguments = [firstRunScript.path, "remember", distantOrigin]
    try? process.run()
  }

  private func toPage(_ line: String) {
    guard pageReady else { waiting.append(line); return }
    webView.callAsyncJavaScript("window.omacInstall && window.omacInstall.line(text)", arguments: ["text": line],
                                in: nil, in: .page, completionHandler: nil)
  }

  /// The macOS password, in a sheet of the app's own: it goes to first-run.sh's stdin and nowhere else.
  private func askPassword(retry: Bool) {
    webView.callAsyncJavaScript("return globalThis.OmacMessages ? OmacMessages.passwordSheet : null", arguments: [:],
                                in: nil, in: .page) { [weak self] result in
      guard let self else { return }
      let words = ((try? result.get()) as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
      let alert = NSAlert()
      alert.alertStyle = retry ? .warning : .informational
      alert.messageText = words["title"] ?? "omac"
      alert.informativeText = (retry ? words["retry"] : words["text"]) ?? ""
      alert.addButton(withTitle: words["confirm"] ?? "OK")
      alert.addButton(withTitle: words["cancel"] ?? "Cancel")
      let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
      alert.accessoryView = field
      alert.window.initialFirstResponder = field
      alert.beginSheetModal(for: self.window) { response in
        let password = response == .alertFirstButtonReturn ? field.stringValue : ""
        field.stringValue = ""
        self.firstRun.answer(password)
      }
    }
  }

  // MARK: The page's buttons

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == "file",
          let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
    switch action {
    case "retry":
      if let distantOrigin, let cockpitURL {
        toPage("::open \(distantOrigin)")
        openDistant(origin: distantOrigin, address: cockpitURL.absoluteString, remembered: distantRemembered)
      } else {
        showInstaller(launchArguments)
      }
    case "connect":
      guard let origin = body["origin"] as? String, let address = body["open"] as? String else { return }
      openDistant(origin: origin, address: address, remembered: false)
    case "local", "change":
      showInstaller([action])
    case "back":
      showInstaller()
    case "openLog":
      NSWorkspace.shared.open(logURL)
    case "installCLT":
      let process = Process()
      process.executableURL = URL(fileURLWithPath: "/usr/bin/xcode-select")
      process.arguments = ["--install"]
      try? process.run()
    default:
      break
    }
  }

  // MARK: Navigation

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard webView.url?.isFileURL == true, !pageReady else { return }
    pageReady = true
    let lines = waiting
    waiting = []
    lines.forEach(toPage)
    if let request = pendingLoad {
      pendingLoad = nil
      webView.load(request)
    }
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    if webView.url?.isFileURL == false { rememberDistant() }
  }

  /// The distant omac did not answer, or sent its first page elsewhere (the browser has it). In the cockpit, a link gone
  /// to the browser is a navigation the app cancelled: no failure.
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    let error = error as NSError
    let replaced = error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled
    let leftCockpit = error.domain == "WebKitErrorDomain" && webView.url?.isFileURL != true
    if !replaced && !leftCockpit { distantUnreachable() }
  }

  /// A stopped server behind Tailscale still answers, in 502.
  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
               decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    let status = (response.response as? HTTPURLResponse)?.statusCode ?? 200
    guard distantOrigin != nil, response.isForMainFrame, status >= 500 else {
      let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
      let saved = isDownload(asked: false, disposition: disposition, shown: response.canShowMIMEType)
      return decisionHandler(saved ? .download : .allow)
    }
    decisionHandler(.cancel)
    distantUnreachable()
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = downloads
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = downloads
  }

  /// A file to save rather than a page to show: Resources/links.js, tested on Linux.
  private func isDownload(asked: Bool, disposition: String?, shown: Bool) -> Bool {
    links?.invokeMethod("downloads", withArguments: [asked, disposition ?? "", shown])?.toBool() ?? false
  }

  private func downloadFailed(_ name: String?) {
    let words = scripts?.objectForKeyedSubscript("OmacMessages")?.objectForKeyedSubscript("downloadFailed")?
      .toDictionary() as? [String: String] ?? [:]
    let named = name.map { (words["named"] ?? "").replacingOccurrences(of: "{name}", with: $0) }
    let alert = NSAlert()
    alert.alertStyle = .warning
    alert.messageText = words["title"] ?? "omac"
    alert.informativeText = [named, words["text"]].compactMap { $0 }.joined(separator: " ")
    alert.beginSheetModal(for: window)
  }

  /// "app", "browser" or "wait" (about:blank, nothing yet): Resources/links.js, tested on Linux. Without it, the window.
  private func destination(_ url: URL?) -> String {
    let arguments: [Any] = [url?.absoluteString ?? "", cockpitURL?.absoluteString ?? "", localHosts,
                            distantOrigin != nil]
    return links?.invokeMethod("destination", withArguments: arguments)?.toString() ?? "app"
  }

  /// A page that leaves the cockpit, in the default browser; never about:blank nor an empty address.
  private func openInBrowser(_ url: URL?) {
    guard let url, destination(url) == "browser" else { return }
    NSWorkspace.shared.open(url)
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    let mainFrame = action.targetFrame?.isMainFrame ?? true
    if mainFrame && destination(url) == "browser" {
      openInBrowser(url)
      return decisionHandler(.cancel)
    }
    decisionHandler(isDownload(asked: action.shouldPerformDownload, disposition: nil, shown: true) ? .download : .allow)
  }

  /// window.open and target=_blank: the cockpit's own pages in this window, the others in the default browser (Claude's
  /// and Google's sign-in pages among them). One that starts on about:blank gets a hidden web view that waits for its
  /// real address, then goes.
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
               for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    let url = action.request.url
    switch destination(url) {
    case "wait":
      let catcher = PopupCatcher(configuration: configuration) { [weak self] catcher, url in
        self?.popups.removeAll { $0 === catcher }
        self?.follow(url)
      }
      popups.append(catcher)
      return catcher.webView
    default:
      follow(url)
      return nil
    }
  }

  private func follow(_ url: URL?) {
    guard let url else { return }
    if destination(url) == "app" { webView.load(URLRequest(url: url)) } else { openInBrowser(url) }
  }

  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.beginSheetModal(for: window) { response in
      completionHandler(response == .OK ? panel.urls : nil)
    }
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Annuler")
    alert.beginSheetModal(for: window) { response in completionHandler(response == .alertFirstButtonReturn) }
  }

  // MARK: Menu

  @objc private func reload(_ sender: Any?) {
    if webView.url?.isFileURL == true { showInstaller() } else { webView.reload() }
  }

  @objc private func changeOmac(_ sender: Any?) { showInstaller(["change"]) }

  /// Never in the middle of an installation: changing would cut it.
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    item.action != #selector(changeOmac(_:)) || !firstRun.running
  }

  private func makeMenu() -> NSMenu {
    let menu = NSMenu()
    let app = NSMenu(title: "omac")
    let changeItem = app.addItem(withTitle: "Changer d’omac…", action: #selector(changeOmac(_:)), keyEquivalent: "")
    changeItem.target = self
    app.addItem(.separator())
    app.addItem(withTitle: "Masquer omac", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(.separator())
    app.addItem(withTitle: "Quitter omac", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let edit = NSMenu(title: "Édition")
    edit.addItem(withTitle: "Annuler", action: Selector(("undo:")), keyEquivalent: "z")
    edit.addItem(withTitle: "Rétablir", action: Selector(("redo:")), keyEquivalent: "Z")
    edit.addItem(.separator())
    edit.addItem(withTitle: "Couper", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copier", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Coller", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "Tout sélectionner", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    let view = NSMenu(title: "Présentation")
    let reloadItem = view.addItem(withTitle: "Recharger", action: #selector(reload(_:)), keyEquivalent: "r")
    reloadItem.target = self
    let windowMenu = NSMenu(title: "Fenêtre")
    windowMenu.addItem(withTitle: "Réduire", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "Fermer", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    for submenu in [app, edit, view, windowMenu] {
      let item = NSMenuItem()
      item.submenu = submenu
      menu.addItem(item)
    }
    NSApp.windowsMenu = windowMenu
    return menu
  }
}

/// The hidden web view handed to a window.open() that starts on about:blank: its first real address goes to DONE (the
/// app's rule decides where), the load itself is cancelled, and the view is let go. A page that closes it first lets it
/// go too.
private final class PopupCatcher: NSObject, WKNavigationDelegate, WKUIDelegate {
  let webView: WKWebView
  private var done: ((PopupCatcher, URL?) -> Void)?

  init(configuration: WKWebViewConfiguration, done: @escaping (PopupCatcher, URL?) -> Void) {
    webView = WKWebView(frame: .zero, configuration: configuration)
    self.done = done
    super.init()
    webView.navigationDelegate = self
    webView.uiDelegate = self
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    let url = action.request.url
    let text = url?.absoluteString ?? ""
    if text.isEmpty || text.lowercased().hasPrefix("about:blank") { return decisionHandler(.allow) }
    decisionHandler(.cancel)
    finish(url)
  }

  func webViewDidClose(_ webView: WKWebView) { finish(nil) }

  private func finish(_ url: URL?) {
    guard let done else { return }
    self.done = nil
    webView.navigationDelegate = nil
    webView.uiDelegate = nil
    done(self, url)
  }
}

/// WKUserContentController keeps its handlers strongly: this keeps the app delegate out of that cycle.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
  private weak var target: WKScriptMessageHandler?
  init(_ target: WKScriptMessageHandler) { self.target = target }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(controller, didReceive: message)
  }
}
