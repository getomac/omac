# omac for Mac

A thin Mac app for someone who never opens a terminal: on first launch it installs omac (Homebrew, the tools,
omac itself, through `install.sh`), or connects to an omac that runs elsewhere (a server, another computer), then shows
its cockpit in its own window. For a new omac, the first-run screens
(#1887) then take over: Claude, accounts, clients. Nothing of the Core or of the cockpit is in the app but omac's code, as
a git bundle, so the person needs no GitHub account.

```
apps/mac/
  Package.swift              the app, built with swift build (Command Line Tools or Xcode)
  Sources/OmacMac/           AppDelegate.swift (the window, the web view, the password sheet), Downloads.swift (the files saved), FirstRun.swift (the driver's process)
  Resources/first-run.sh     what the app runs at each launch: which omac to open, then the three steps, as marker lines
  Resources/askpass.sh       sudo's askpass for the Homebrew install: the password the sheet took
  Resources/installer.*      the app's window: the choice, the connection, the installation (HTML, its words in messages.js), in the cockpit's Void tokens
  Resources/links.js         where a link opens (the window or the browser) and what is saved as a file, run by the app in JavaScriptCore
  Info.plist                 the app's, its version filled in by the build
  assets/                    AppIcon.png, drawn from the iOS app's icon by render-icon.mjs
  scripts/build-dmg.sh       builds omac.app and the .dmg, on a Mac
  tests/                     node --test apps/mac/tests/first-run.test.mjs apps/mac/tests/installer.test.mjs (links.js too)
```

## Build the .dmg (on your Mac)

```sh
apps/mac/scripts/build-dmg.sh          # prints apps/mac/build/omac-YYYY.MM.DD-COMMIT.dmg
```

It takes `main` of the public repository, `getomac/omac` (`--from URL`, `--branch NAME` for another), puts it in the app
with its history, and builds the app from it. This checkout is not read: an app you give away never holds the history of
a private repository, nor a change not published yet. It runs `swift build`, draws its icon, and makes the `.dmg` (`hdiutil`, with a link to Applications).

**Signing.** Without an Apple Developer account the app is signed ad hoc: the first time, the person opens it with
a **right click › Open**, then **Open** in the dialog (on macOS 15 and later: System Settings › Privacy & Security ›
*Open Anyway*). With a Developer ID, nothing to explain:

```sh
xcrun notarytool store-credentials omac-notary      # once: Apple ID, team, app-specific password, in the keychain
OMAC_MAC_IDENTITY="Developer ID Application: NAME (TEAMID)" OMAC_MAC_NOTARY_PROFILE=omac-notary \
  apps/mac/scripts/build-dmg.sh
```

No key or password is ever in the repo: the identity and the notary profile live in your keychain.

## Which omac it opens

`Resources/first-run.sh` decides at each launch, in this order:

1. **A distant omac opened before**: straight to it.
2. **A Mac that works for a distant omac** (joined by `omac worker setup`: `~/.local/state/omac/worker.env`): the
   connection screen, that omac's address filled in. Nothing is installed and no local `omac serve` is started. The
   app reads the address in that file, never its token, and never touches the worker's service.
3. **omac installed on this Mac**: its cockpit, with no question.
4. **A new Mac**: *Installer omac sur ce Mac* or *Me connecter à mon omac*.

**Connecting** takes the omac's https address or a pairing link (Settings › Share to a device), read by the iPhone
app's rule (`apps/ios/www/core-address.js`, copied into the app by the build). The link signs in at once; with the
address alone the cockpit asks for the link. The address is kept once the page came, in
`~/.local/share/omac-app/address` (0600), never with a token: the cockpit keeps its session in the window's storage, as in
a browser. An omac that does not answer in 15 seconds, or answers in 5xx, gets a screen with *Réessayer* and *Changer
d'adresse*.

**omac › Changer d'omac…** asks again, without uninstalling anything (greyed out during an installation). Choosing this
Mac's omac forgets the distant one.

**Limits.**
- No notifications from the app: Web Push is Safari's and its web apps', not an app's web view. Turn them on on the
  phone or in the browser's cockpit.
- The microphone's reason is in `Info.plist`, but the cockpit does not use it today (reading aloud needs none). A
  Developer ID build would also need the `com.apple.security.device.audio-input` entitlement.

## This Mac's omac

The app shows the three steps of `Resources/first-run.sh`:

1. **Outils (tools).** On a new Mac: the network is checked, then, when Homebrew is missing, the account must be an
   administrator and the app asks the **macOS password once**, in its own sheet (three tries). It goes to sudo
   through `askpass.sh` and a 0600 file removed at once, never to the page nor the log. Homebrew's own installer
   (`NONINTERACTIVE=1`) installs the **Command Line Tools** when they are missing. Homebrew is put on the PATH of
   `~/.zprofile`. Homebrew already there: no password at all; but when its repository (`brew --repository`) belongs to
   another account of the Mac, the step stops and says to run `sudo chown -R $USER PATH` in Terminal (the app never does).
2. **omac.** The app's `omac.bundle` is copied to `~/.local/share/omac-app/` and cloned to `~/.local/share/omac`
   (its `origin`), then `install.sh --yes --no-browser` runs: brew installs **git, node (24 or newer), jq, tmux, curl,
   gh, terminal-notifier**, **Claude Code** comes from its own installer (else `brew install --cask claude-code`),
   then the Core's packages, the cockpit's build, the links (`~/.local/bin/omac`) and `omac login on` (a LaunchAgent
   starts `omac watch` and `omac serve` at login).
3. **Cockpit.** `omac serve` is started if it is not running, and the window opens its address (`omac serve --url`), or
   this Mac's own (`omac serve --local`) when its Tailscale address does not answer: Tailscale is off.
   The cockpit's own links stay in the window, even in `target=_blank` or `window.open()`: its address (that of
   `omac serve --url`, its tailnet name included), 127.0.0.1, localhost and this Mac's own name. Links to other sites
   (Claude's and Google's sign-in pages) and `mailto:` open in the default browser, never with the token; a
   `window.open()` that starts on `about:blank` is followed to its real address first (`Resources/links.js`). With a
   distant omac, only its own address stays in the window: 127.0.0.1 and this Mac's name open in the browser.
   A link with `download`, a response sent as an attachment and a type the web view cannot draw are **saved in
   Downloads**, under the server's name (a name already taken gets a number, nothing is overwritten), then shown in the
   Finder; the cockpit stays where it was, and a failure is said in a sheet. macOS asks once for access to Downloads.

The next launches go straight to step 3, and so does the first one on a Mac where omac is already installed from any
clone (`~/.local/bin/omac` or `~/.config/omac/bin/omac`): install.sh is never run again and nothing is relinked. A failed step says what is missing and how to fix it (no network, not an
administrator, password refused, Homebrew, Homebrew owned by another account, the Command Line Tools with an *Install the tools* button, omac's install,
the cockpit), with **Réessayer**; the log is in the window and in `~/Library/Logs/omac/install.log`, without the cockpit's token.

**Claude.** The person signs in to Claude on the cockpit's first-run screen (*Bienvenue*), in the app's window.

**Updates.** No auto-update: send a newer `.dmg`. Once it replaces the app in Applications, the next launch copies
its bundle where the clone's `origin` points; the cockpit's update badge sees the new commits and `omac update`
pulls them. An omac installed otherwise (cloned from GitHub) is never repointed.
A Mac installed by an app of before the public repository has another history: the next launch moves its clone to the new
one (the former code stays in the branch `before-public`) and runs `omac update --restart`, unless the clone has commits
of its own or a changed file in the way (`history_follow`).

**The window's look.** `?demo=choice|installed|connect|invalid|connecting|unreachable|running|password|done|failed-CODE` on
`installer.html` forces a state, to see it in a browser (`python3 -m http.server` in the built app's
`build/omac.app/Contents/Resources/`, where the address rule is).
