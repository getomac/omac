#!/usr/bin/env bash
# omac — install.sh on a bare Mac and on Linux, each in a throwaway sandbox: its
# own HOME and copy of the repository, a PATH of macOS's own tools (so
# /bin/bash 3.2) without git, curl, tmux or jq, and a stub brew that installs
# what it is asked for (git, jq and curl linked from this machine, the rest as
# stubs that succeed). launchctl, open and osascript are stubs too, tmux's
# sockets are in the sandbox, and omac serve listens from port 17685. A bare Mac
# (ask, yes, app, worker) is tested on a Mac only, the rest anywhere.
#   ask    a bare Mac answering no: one question that names every missing tool, nothing installed
#   yes    a bare Mac with --yes: every tool installed, the cockpit in the
#          browser, and omac doctor clean once signed in (gh's stub is, and a
#          Claude credentials file stands for /login)
#   app    a bare Mac with --yes --no-browser (the Mac app, apps/mac): the cockpit
#          is not opened
#   brew   uname says a Mac without Homebrew (#2132), its installer a stand-in: accepted, installed after the password, found
#          at once and by the clone's own script; brew-no: refused; brew-fails, brew-password, brew-offline, brew-user (no
#          administrator): it stops and says why; brew-app: no terminal, so no password; brew-hidden-*: there but not on the PATH
#   linux  uname says Linux: apt-get (a stub, as sudo) installs the missing tools, then on;
#          linux-no: the answer is no, and it stops on the command to run
#   screen Linux on a terminal (#2111): one question, the bar, the detail in the log, the cockpit's address at the end; run
#          again, nothing asked; screen-no: refused; screen-fails: a build that fails; screen-lines: without colours;
#          screen-narrow: 60 columns, in French, ~/.local/bin not on the PATH; plain: no terminal, the lines the Mac app reads
#   server uname says Linux, no desktop, node 24 downloaded from a local copy of
#          nodejs.org, its checksum verified (a wrong one installs nothing)
#   worker --worker URL TOKEN (#1178): what a worker needs, joined and started with
#          the session, no cockpit, omac serve nor omac watch, omac doctor of a
#          worker; on a bare Mac with --yes, and on Linux (anywhere): linger turned
#          on, the claude of ~/.local/bin in its inventory; with no systemd session
#          (su), what to do said instead of a systemctl failure
#   shared --shared-vps as root, every system command a stub with its state: the
#          ceilings from a made-up meminfo, a second run that changes nothing, the
#          system's Docker left alone, the terminfo, the uninstall
set -uo pipefail

on_mac=""; [ "$(uname -s)" = Darwin ] && on_mac=yes
here=$(cd "$(dirname "$0")/.." && pwd)
tmp="${TMPDIR:-/tmp}"
root=$(mktemp -d "${tmp%/}/omac-install.XXXXXX")
host_path="$PATH"
failures=0

fail() { printf 'FAIL %s\n' "$*"; failures=$((failures + 1)); }

stub() { printf '#!/bin/sh\n%s\n' "${3:-exit 0}" > "$1/$2"; chmod +x "$1/$2"; }

sandbox() {
  local box="$root/$1" tools
  mkdir -p "$box/home" "$box/omac" "$box/sys" "$box/stubs" "$box/brewbin"
  (cd "$here" && git ls-files -z -co --exclude-standard | tar --null -T - -cf -) | tar -xf - -C "$box/omac"
  for tools in /usr/sbin /sbin /usr/bin /bin; do ln -sfn "$tools"/* "$box/sys/"; done
  rm -f "$box/sys/git" "$box/sys/curl" "$box/sys/tmux" "$box/sys/jq"
  stub "$box/stubs" launchctl
  stub "$box/stubs" sudo 'exec "$@"'
  stub "$box/stubs" apt-get 'echo "$*" >> "$SANDBOX/apt.log"'
  stub "$box/stubs" open
  stub "$box/stubs" osascript
  stub "$box/stubs" systemctl 'exit 1'
  stub "$box/stubs" loginctl
  cat > "$box/stubs/brew" <<'BREW'
#!/bin/sh
echo "$*" >> "$SANDBOX/brew.log"
[ "$1" = install ] || exit 0
for formula; do :; done
case "$formula" in claude-code) tool=claude ;; *) tool=$formula ;; esac
real=$(PATH=$SANDBOX_HOST_PATH; command -v "$tool")
case "$tool" in git|jq|curl) [ -n "$real" ] && exec ln -s "$real" "$SANDBOX/brewbin/$tool" ;; esac
case "$tool" in node) printf '#!/bin/sh\necho 24\n' > "$SANDBOX/brewbin/$tool" ;; *) printf '#!/bin/sh\nexit 0\n' > "$SANDBOX/brewbin/$tool" ;; esac
chmod +x "$SANDBOX/brewbin/$tool"
[ "$tool" != node ] || cp "$SANDBOX/npm-stub" "$SANDBOX/brewbin/npm"
BREW
  chmod +x "$box/stubs/brew"
  # npm: the packages in, the front built; FAIL_BUILD: it stops.
  stub "$box" npm-stub 'echo "$*" >> "$SANDBOX/npm.log"
case "$1" in
  ci) mkdir -p node_modules ;;
  run) [ ! -e "$SANDBOX/fail-build" ] || { echo "vite: no space left on device" >&2; exit 1; }; mkdir -p dist.next; echo page > dist.next/index.html ;;
esac'
}

# A Linux machine with node 24, whose omac serve is a server that answers 401, and curl and jq of this machine.
linux_sandbox() {
  local box="$root/$1"
  sandbox "$1"
  stub "$box/stubs" uname 'if [ "${1:-}" = -s ]; then echo Linux; else exec /usr/bin/uname "$@"; fi'
  stub "$box/stubs" sudo 'case "$1" in -n|-v) exit 0 ;; esac; exec "$@"'
  ln -s "$(command -v curl)" "$box/stubs/curl"; ln -s "$(command -v jq)" "$box/stubs/jq"
  cp "$box/npm-stub" "$box/stubs/npm"
  stub "$box/stubs" node 'case "$*" in *process.versions*) echo 24 ;; *core/server.ts*) exec python3 "$SANDBOX/server.py" "$@" ;; esac'
  cat > "$box/server.py" <<'SERVER'
import http.server, sys
class Answer(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(401); self.end_headers()
    def log_message(self, *_): pass
http.server.HTTPServer((sys.argv[-2], int(sys.argv[-1])), Answer).serve_forever()
SERVER
}

run() {
  local box="$root/$1"; shift
  ( cd "$box/home" && env -i HOME="$box/home" USER="${USER:-omac}" TERM=dumb TMPDIR="$box/" TMUX_TMPDIR="$box" \
    PATH="$box/stubs:$box/brewbin:$box/home/.local/bin:$box/sys" \
    OMAC_CLAUDE_INSTALL_URL=file:///nonexistent OMAC_SERVE_PORT=17685 OMAC_SERVE_PORT_TRIES=20 SANDBOX="$box" SANDBOX_HOST_PATH="$host_path" "$@" )
}

# python3 -c "$on_terminal" COMMAND...: COMMAND on a terminal of its own, stdin
# typed into it up front (macOS's script(1) types an end of file first).
on_terminal='
import fcntl, os, pty, struct, sys, termios
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, int(os.environ.get("WIDTH", "100")), 0, 0))
    os.execvp(sys.argv[1], sys.argv[1:])
os.write(fd, sys.stdin.buffer.read())
while True:
    try:
        chunk = os.read(fd, 4096)
    except OSError:
        break
    if not chunk:
        break
    sys.stdout.buffer.write(chunk)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
'

# What the installs started (omac serve, omac watch) runs from the sandbox.
cleanup() {
  local tries=50
  pkill -f "$root/"
  while pgrep -f "$root/" >/dev/null && [ "$tries" -gt 0 ]; do tries=$((tries - 1)); sleep 0.1; done
  [ "$failures" -gt 0 ] || rm -rf "$root"
}
trap cleanup EXIT

if [ -n "$on_mac" ]; then
sandbox ask
echo n > "$root/ask/answers"
run ask python3 -c "$on_terminal" bash "$root/ask/omac/install.sh" < "$root/ask/answers" > "$root/ask/out" 2>&1
for tool in git node jq tmux curl gh terminal-notifier; do
  grep -q "^    - .*\b$tool\b.*(Homebrew)" "$root/ask/out" || fail "ask: the question does not name $tool"
done
[ "$(grep -c 'Go ahead?' "$root/ask/out")" = 1 ] || fail "ask: a bare Mac is not asked once"
grep -q '^install' "$root/ask/brew.log" 2>/dev/null && fail "ask: brew installed though every answer was no: $(tr '\n' ',' < "$root/ask/brew.log")"

sandbox yes
run yes bash "$root/yes/omac/install.sh" --yes > "$root/yes/out" 2>&1 || fail "yes: install.sh --yes exits $?: $(tail -n 5 "$root/yes/out")"
for formula in git node jq tmux curl gh terminal-notifier "--cask claude-code"; do
  grep -qx "install $formula" "$root/yes/brew.log" 2>/dev/null || fail "yes: no brew install $formula"
done
mkdir -p "$root/yes/home/.claude" && echo '{}' > "$root/yes/home/.claude/.credentials.json"
run yes env PATH="$root/yes/stubs:$root/yes/brewbin:$root/yes/home/.local/bin:$root/yes/sys:/opt/homebrew/bin:/usr/local/bin" \
  omac doctor > "$root/yes/doctor" 2>&1 || fail "yes: omac doctor is not clean: $(grep -A1 '✗' "$root/yes/doctor")"

sandbox app
stub "$root/app/stubs" open 'echo "$*" >> "$SANDBOX/open.log"'
run app bash "$root/app/omac/install.sh" --yes --no-browser > "$root/app/out" 2>&1 || fail "app: install.sh --yes --no-browser exits $?: $(tail -n 5 "$root/app/out")"
[ -s "$root/app/open.log" ] && fail "app: --no-browser opened the cockpit: $(cat "$root/app/open.log")"
grep -q "Opening the cockpit" "$root/app/out" && fail "app: --no-browser says it opens the cockpit"

sandbox worker
run worker bash "$root/worker/omac/install.sh" --yes --worker https://vps.example.ts.net 0123abcd > "$root/worker/out" 2>&1 || fail "worker: install.sh --worker exits $?: $(tail -n 5 "$root/worker/out")"
for formula in git node jq tmux curl gh "--cask claude-code"; do
  grep -qx "install $formula" "$root/worker/brew.log" 2>/dev/null || fail "worker: no brew install $formula"
done
grep -qx "install terminal-notifier" "$root/worker/brew.log" && fail "worker: terminal-notifier installed, though a worker notifies through the cockpit"
grep -q "Building the cockpit" "$root/worker/out" && fail "worker: the cockpit is built"
[ -s "$root/worker/home/.local/state/omac/worker.env" ] || fail "worker: not joined"
[ "$(ls "$root/worker/home/Library/LaunchAgents" 2>/dev/null)" = dev.omac.worker.plist ] || fail "worker: the LaunchAgents are not the worker's alone: $(ls "$root/worker/home/Library/LaunchAgents" 2>/dev/null)"
grep -q "installed as a worker" "$root/worker/out" || fail "worker: install.sh stops before the end"
run worker omac doctor > "$root/worker/doctor" 2>&1
grep -q "Worker" "$root/worker/doctor" && ! grep -q "omac serve)" "$root/worker/doctor" || fail "worker: omac doctor is not a worker's: $(head -n 40 "$root/worker/doctor")"

fi

sandbox linux
stub "$root/linux/stubs" uname 'if [ "${1:-}" = -s ]; then echo Linux; else exec /usr/bin/uname "$@"; fi'
stub "$root/linux/stubs" node 'echo 18'
run linux bash "$root/linux/omac/install.sh" > "$root/linux/out" 2>&1 && fail "linux: install.sh goes on without a node omac runs on"
grep -qx "update -qq" "$root/linux/apt.log" 2>/dev/null || fail "linux: no apt-get update before the install"
for tool in git tmux jq curl; do
  grep -Eq "^install -y -qq (.* )?$tool( |$)" "$root/linux/apt.log" 2>/dev/null || fail "linux: apt-get does not install $tool: $(cat "$root/linux/apt.log" 2>/dev/null)"
done
grep -q "OMAC needs node 24 or newer: sudo apt install nodejs" "$root/linux/out" || fail "linux: no package to install for a node older than 24"
grep -q "OMAC is installed" "$root/linux/out" && fail "linux: install.sh says it is installed without node"

sandbox linux-no
stub "$root/linux-no/stubs" uname 'if [ "${1:-}" = -s ]; then echo Linux; else exec /usr/bin/uname "$@"; fi'
echo n | run linux-no python3 -c "$on_terminal" bash "$root/linux-no/omac/install.sh" > "$root/linux-no/out" 2>&1 && fail "linux-no: install.sh goes on without git, tmux, jq and curl"
grep -q "^    sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq .*git" "$root/linux-no/out" || fail "linux-no: no command to run: $(tail -n 3 "$root/linux-no/out")"
[ -s "$root/linux-no/apt.log" ] && fail "linux-no: apt-get ran though the answer was no: $(cat "$root/linux-no/apt.log")"
grep -q "OMAC is installed" "$root/linux-no/out" && fail "linux-no: install.sh says it is installed"

# What a sandbox started stopped, its port free for the next.
quiet() { pkill -f "$root/$1/"; while pgrep -f "$root/$1/" >/dev/null; do sleep 0.1; done; }

# screen_run BOX ANSWER [NAME=VALUE…]: the installer on a terminal, its question answered; WIDTH, its columns.
screen_run() {
  local box="$1" answer="$2"; shift 2
  printf '%s\n' "$answer" | run "$box" env TERM=xterm-256color LANG=C.UTF-8 DISPLAY=:9 "$@" python3 -c "$on_terminal" bash "$root/$box/omac/install.sh" > "$root/$box/out" 2>&1
}
screen_text() { sed $'s/\r/\\\n/g; s/\033\\[[0-9;?]*[A-Za-z]//g' "$root/$1/out"; }
escape=$(printf '\033')

# A Mac without Homebrew, on any machine: what is asked of the Mac is written in calls.log, in its order. Homebrew's
# installer stands in a file; git clones the sandbox's omac. The real installer is never reached.
brew_sandbox() {
  local box="$root/$1" prefix="${2:-opt/homebrew}"
  sandbox "$1"
  mv "$box/stubs/brew" "$box/brew-stub"
  rm -f "$box/sys/brew" "$box/sys/node" "$box/sys/npm" "$box/sys/gh" "$box/sys/claude"
  stub "$box/stubs" uname 'case "${1:-}" in -s) echo Darwin ;; -m) echo arm64 ;; *) exec /usr/bin/uname "$@" ;; esac'
  stub "$box/stubs" defaults 'exit 1'
  stub "$box/stubs" dseditgroup '[ ! -e "$SANDBOX/no-admin" ]'
  stub "$box/stubs" sudo 'echo "sudo $*" >> "$SANDBOX/calls.log"; case "$*" in "-n true") exit 1 ;; -v) [ ! -e "$SANDBOX/bad-password" ] ;; esac'
  stub "$box/stubs" git 'echo "git $*" >> "$SANDBOX/calls.log"; case "$1" in clone) for last; do :; done; mkdir -p "$last" && cp -R "$SANDBOX/omac/." "$last/" ;; *) exit 1 ;; esac'
  ln -s "$(command -v curl)" "$box/stubs/curl"
  printf '%s\n' 'echo "homebrew NONINTERACTIVE=$NONINTERACTIVE" >> "$SANDBOX/calls.log"' \
    '[ ! -e "$SANDBOX/brew-breaks" ] || { echo "Failed during: no space left"; exit 1; }' \
    "mkdir -p \"\$SANDBOX/sysroot/$prefix/bin\" && cp \"\$SANDBOX/brew-stub\" \"\$SANDBOX/sysroot/$prefix/bin/brew\"" > "$box/homebrew.sh"
}
# brew_run BOX ANSWER [OPTION…]: the installer piped as the README's command does, on a terminal, its question answered.
brew_run() {
  local box="$1" answer="$2"; shift 2
  printf '%s\n' "$answer" | run "$box" env TERM=xterm-256color LANG=C.UTF-8 SHELL=/bin/zsh OMAC_SYSROOT="$root/$box/sysroot" \
    OMAC_BREW_INSTALL_URL="file://$root/$box/homebrew.sh" OMAC_DIR="$root/$box/dest" \
    python3 -c "$on_terminal" bash -c 'bash -s -- "$@" < "$SANDBOX/omac/install.sh"' _ --no-browser "$@" > "$root/$box/out" 2>&1
}
nothing_installed() { grep -Eq '^(homebrew|git clone)' "$root/$1/calls.log" 2>/dev/null && fail "$1: something was installed: $(tr '\n' ',' < "$root/$1/calls.log")"; [ ! -e "$root/$1/brew.log" ] || fail "$1: brew ran"; }

brew_sandbox brew
brew_run brew "" || fail "brew: install.sh exits $?: $(screen_text brew | tail -n 12)"
[ "$(screen_text brew | grep -c 'Go ahead?')" = 1 ] || fail "brew: not one question"
screen_text brew | grep -q "^    - Homebrew, with Apple's command line tools (several minutes, your Mac's password will be asked)" || fail "brew: the question does not say Homebrew, its time and the password"
[ "$(grep -xn 'sudo -v' "$root/brew/calls.log" | cut -d: -f1 | head -n 1)" -lt "$(grep -n '^homebrew NONINTERACTIVE=1' "$root/brew/calls.log" | cut -d: -f1)" ] || fail "brew: the password is not asked before Homebrew: $(cat "$root/brew/calls.log")"
[ "$(screen_text brew | grep -n "needs your Mac's password" | head -n 1 | cut -d: -f1)" -lt "$(screen_text brew | grep -n '■\|□' | head -n 1 | cut -d: -f1)" ] || fail "brew: the bar is drawn before the password is asked"
grep -qx 'sudo -k' "$root/brew/calls.log" || fail "brew: the password's hold is not given up"
[ "$(grep -c '^homebrew' "$root/brew/calls.log")" = 1 ] || fail "brew: Homebrew is installed twice"
[ "$(grep -n '^homebrew' "$root/brew/calls.log" | cut -d: -f1)" -lt "$(grep -n '^git clone' "$root/brew/calls.log" | cut -d: -f1)" ] || fail "brew: the clone does not wait for Homebrew, which brings git"
for formula in jq tmux gh node; do grep -qx "install $formula" "$root/brew/brew.log" 2>/dev/null || fail "brew: the clone's script does not find brew: no brew install $formula"; done
screen_text brew | grep -q "Homebrew (several minutes)" || fail "brew: the step does not say how long it takes"
[ "$(grep -c "brew shellenv" "$root/brew/home/.zprofile" 2>/dev/null)" = 1 ] || fail "brew: brew is not on the PATH of the next terminals"
quiet brew

brew_sandbox brew-no
brew_run brew-no n && fail "brew-no: install.sh goes on"
nothing_installed brew-no
grep -q 'sudo -v' "$root/brew-no/calls.log" 2>/dev/null && fail "brew-no: the password is asked"
screen_text brew-no | grep -qF "    /bin/bash -c \"\$(curl -fsSL file://$root/brew-no/homebrew.sh)\"" || fail "brew-no: Homebrew's command is not given"
screen_text brew-no | grep -q "^    brew install .*node" || fail "brew-no: the tools' command is not given"

brew_sandbox brew-fails
touch "$root/brew-fails/brew-breaks"
brew_run brew-fails "" && fail "brew-fails: install.sh goes on"
for said in "Homebrew did not install" "Failed during: no space left" "https://brew.sh"; do screen_text brew-fails | grep -q "$said" || fail "brew-fails: not said: $said"; done
grep -q '^git clone' "$root/brew-fails/calls.log" && fail "brew-fails: omac is cloned"
grep -qx 'sudo -k' "$root/brew-fails/calls.log" || fail "brew-fails: the password's hold is not given up"

brew_sandbox brew-password
touch "$root/brew-password/bad-password"
brew_run brew-password "" && fail "brew-password: install.sh goes on"
nothing_installed brew-password
screen_text brew-password | grep -q "password was not accepted" || fail "brew-password: not said"

brew_sandbox brew-offline
rm "$root/brew-offline/homebrew.sh"
brew_run brew-offline "" && fail "brew-offline: install.sh goes on"
nothing_installed brew-offline
screen_text brew-offline | grep -q "could not be downloaded" || fail "brew-offline: not said"

brew_sandbox brew-user
touch "$root/brew-user/no-admin"
brew_run brew-user "" && fail "brew-user: install.sh goes on"
nothing_installed brew-user
screen_text brew-user | grep -q "only an administrator of this Mac can install" || fail "brew-user: not said"
screen_text brew-user | grep -q 'Go ahead?' && fail "brew-user: asked though it cannot go on"

brew_sandbox brew-app
run brew-app env OMAC_SYSROOT="$root/brew-app/sysroot" OMAC_BREW_INSTALL_URL="file://$root/brew-app/homebrew.sh" \
  python3 -c 'import subprocess, sys; sys.exit(subprocess.call(sys.argv[1:], stdin=subprocess.DEVNULL, start_new_session=True))' \
  bash "$root/brew-app/omac/install.sh" --yes --no-browser > "$root/brew-app/out" 2>&1 && fail "brew-app: install.sh goes on without Homebrew"
grep -q "Homebrew not found — install it from https://brew.sh, then re-run." "$root/brew-app/out" || fail "brew-app: its message changed"
[ -s "$root/brew-app/calls.log" ] && grep -q '^sudo\|^homebrew' "$root/brew-app/calls.log" && fail "brew-app: a password or Homebrew without a terminal"

for prefix in opt/homebrew usr/local; do
  hidden="brew-hidden-${prefix##*/}"
  brew_sandbox "$hidden"
  mkdir -p "$root/$hidden/sysroot/$prefix/bin" && cp "$root/$hidden/brew-stub" "$root/$hidden/sysroot/$prefix/bin/brew"
  brew_run "$hidden" n && fail "$hidden: install.sh goes on"
  screen_text "$hidden" | grep -q "^    - .*node (Homebrew)" || fail "$hidden: brew is not found: $(screen_text "$hidden" | tail -n 5)"
  screen_text "$hidden" | grep -q "command line tools" && fail "$hidden: Homebrew is offered though it is there"
done

fake_node_dist() {
  local dist="$1" arch="$2" bad="${3:-}" name="node-v24.0.0-linux-$2" sum
  mkdir -p "$dist/$name/bin"
  printf '#!/bin/sh\necho 24\n' > "$dist/$name/bin/node"
  printf '#!/bin/sh\nexec "$SANDBOX/npm-stub" "$@"\n' > "$dist/$name/bin/npm"
  chmod +x "$dist/$name/bin/node" "$dist/$name/bin/npm"
  tar -czf "$dist/$name.tar.gz" -C "$dist" "$name"
  sum=$({ sha256sum "$dist/$name.tar.gz" 2>/dev/null || shasum -a 256 "$dist/$name.tar.gz"; } | cut -d' ' -f1)
  [ -z "$bad" ] || sum=$(printf '%064d' 0)
  printf '%s  %s.tar.gz\n' "$sum" "$name" > "$dist/SHASUMS256.txt"
}

for variant in good bad; do
  sandbox "server-$variant"
  stub "$root/server-$variant/stubs" uname 'if [ "${1:-}" = -s ]; then echo Linux; else exec /usr/bin/uname "$@"; fi'
  stub "$root/server-$variant/stubs" node 'echo 18'
  ln -s "$(command -v curl)" "$root/server-$variant/stubs/curl"
  case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; *) arch=x64 ;; esac
  if [ "$variant" = good ]; then fake_node_dist "$root/server-$variant/dist" "$arch"; else fake_node_dist "$root/server-$variant/dist" "$arch" bad; fi
  run "server-$variant" env OMAC_NODE_DIST="file://$root/server-$variant/dist" bash "$root/server-$variant/omac/install.sh" --no-browser > "$root/server-$variant/out" 2>&1; echo $? > "$root/server-$variant/status"
done
[ "$(cat "$root/server-good/status")" = 0 ] || fail "server-good: install.sh fails: $(tail -n 5 "$root/server-good/out")"
[ "$(cat "$root/server-bad/status")" = 1 ] || fail "server-bad: install.sh goes on with no node"
[ "$(run server-good "$root/server-good/home/.local/bin/node")" = 24 ] || fail "server: node 24 is not in ~/.local/bin"
grep -qx "install -g pnpm --prefix $root/server-good/home/.local" "$root/server-good/npm.log" 2>/dev/null || fail "server: pnpm is not installed in ~/.local"
[ -e "$root/server-bad/home/.local/bin/node" ] && fail "server: a node with a wrong checksum was installed"
grep -q "OMAC needs node 24 or newer" "$root/server-bad/out" || fail "server: a wrong checksum is not warned about"

linux_sandbox screen
screen_run screen "" || fail "screen: install.sh exits $?: $(screen_text screen | tail -n 5)"
[ "$(screen_text screen | grep -c 'Go ahead?')" = 1 ] || fail "screen: not one question"
screen_text screen | grep -q "^    - git, tmux (apt-get, with sudo)" || fail "screen: the question does not say what sudo installs"
screen_text screen | grep -q "■■■■□□□□.*Installing Claude Code" || screen_text screen | grep -q "■□□□□.*Building the cockpit" || fail "screen: no bar on a real step"
screen_text screen | grep -q "==>" && fail "screen: the detail runs on the screen"
grep -q "==> Building the cockpit" "$root/screen/home/.local/state/omac-install.log" || fail "screen: the detail is not in the log"
screen_text screen | grep -q "Your cockpit is ready: http://127.0.0.1:17685/#token=" || fail "screen: no address at the end: $(screen_text screen | tail -n 5)"
grep -q "token=" "$root/screen/home/.local/state/omac-install.log" && fail "screen: the log holds the cockpit's token"
screen_text screen | grep -q "Later, omac start opens it again" || fail "screen: no way back is given"
quiet screen
for tool in git tmux gh qrencode claude; do stub "$root/screen/stubs" "$tool"; done
screen_run screen "" || fail "screen: a second run exits $?"
screen_text screen | grep -q 'Go ahead?' && fail "screen: a second run asks again with nothing to install"
quiet screen

linux_sandbox screen-no
screen_run screen-no n && fail "screen-no: install.sh goes on"
[ -s "$root/screen-no/apt.log" ] && fail "screen-no: apt-get ran though the answer was no"
screen_text screen-no | grep -q "^    sudo env .*apt-get install .*git" || fail "screen-no: no command to run"

linux_sandbox screen-fails
touch "$root/screen-fails/fail-build"
screen_run screen-fails "" && fail "screen-fails: a build that fails passes"
for said in "stopped: Building the cockpit" "vite: no space left" "omac-install.log"; do
  screen_text screen-fails | grep -q "$said" || fail "screen-fails: not said: $said"
done
screen_text screen-fails | grep -q "Installed\." && fail "screen-fails: it says it is installed"

linux_sandbox screen-lines
screen_run screen-lines "" NO_COLOR=1 || fail "screen-lines: install.sh exits $?"
grep -q "$escape" "$root/screen-lines/out" && fail "screen-lines: escape codes without colours"
grep -q "^  5/6  Building the cockpit" "$root/screen-lines/out" || fail "screen-lines: no line per step"
grep -q "Your cockpit is ready" "$root/screen-lines/out" || fail "screen-lines: no address at the end"
quiet screen-lines

linux_sandbox screen-narrow
screen_run screen-narrow "" WIDTH=60 OMAC_LANG=fr SHELL=/bin/bash PATH="$root/screen-narrow/stubs:$root/screen-narrow/sys" || fail "screen-narrow: install.sh exits $?"
screen_text screen-narrow | grep "■" | awk 'length($0) > 60 { exit 1 }' || fail "screen-narrow: the bar is wider than the terminal"
screen_text screen-narrow | grep -q "Plus tard, ~/.local/bin/omac start le rouvre" || fail "screen-narrow: omac start would not be found in this terminal: $(screen_text screen-narrow | tail -n 5)"
quiet screen-narrow

linux_sandbox plain
run plain env DISPLAY=:9 bash "$root/plain/omac/install.sh" --yes > "$root/plain/out" 2>&1 || fail "plain: install.sh exits $?"
for line in "==> Installing claude with its own installer" "==> Installing OMAC Core's packages" "==> Building the cockpit" "==> Linking "; do
  grep -q "^$line" "$root/plain/out" || fail "plain: no line for the Mac app: $line"
done
grep -q "■\|$escape\|token=" "$root/plain/out" && fail "plain: a bar, escape codes or the token without a terminal"

sandbox worker-linux
stub "$root/worker-linux/stubs" uname 'if [ "${1:-}" = -s ]; then echo Linux; else exec /usr/bin/uname "$@"; fi'
stub "$root/worker-linux/stubs" node 'echo 18'
stub "$root/worker-linux/stubs" systemctl 'echo "systemctl $*" >> "$SANDBOX/systemctl.log"'
stub "$root/worker-linux/stubs" loginctl 'echo "loginctl $*" >> "$SANDBOX/loginctl.log"; [ "$1" = show-user ] && echo no; exit 0'
ln -s "$(command -v jq)" "$root/worker-linux/stubs/jq"
mkdir -p "$root/worker-linux/home/.local/bin"
stub "$root/worker-linux/home/.local/bin" claude 'echo "2.1.330 (Claude Code)"'
run worker-linux bash "$root/worker-linux/omac/install.sh" --worker https://vps.example.ts.net > "$root/worker-linux/out" 2>&1 && fail "worker-linux: --worker without a token is accepted"
run worker-linux bash "$root/worker-linux/omac/install.sh" --worker https://vps.example.ts.net 0123abcd > "$root/worker-linux/out" 2>&1 || fail "worker-linux: install.sh --worker exits $?: $(tail -n 5 "$root/worker-linux/out")"
grep -qx "systemctl --user enable --now omac-worker.service" "$root/worker-linux/systemctl.log" || fail "worker-linux: the worker does not start with the session"
grep -q "omac-watch\|omac-serve" "$root/worker-linux/systemctl.log" && fail "worker-linux: omac watch or omac serve started"
grep -qx "loginctl enable-linger ${USER:-omac}" "$root/worker-linux/loginctl.log" || fail "worker-linux: linger is not turned on: $(cat "$root/worker-linux/loginctl.log" 2>/dev/null)"
unit_path=$(sed -n 's/^Environment=PATH=//p' "$root/worker-linux/home/.config/systemd/user/omac-worker.service")
inventory=$(run worker-linux env PATH="$unit_path" omac worker inventory 2>/dev/null)
[ "$(printf '%s' "$inventory" | jq -r '.versions.claude // empty' 2>/dev/null)" = 2.1.330 ] \
  || fail "worker-linux: the service's inventory does not declare the claude of ~/.local/bin, signed in or not: $inventory"
[ -f "$root/worker-linux/home/.config/systemd/user/omac-worker.service" ] || fail "worker-linux: no omac-worker unit"
grep -q "Building the cockpit" "$root/worker-linux/out" && fail "worker-linux: the cockpit is built"
[ "$(sed -n 's/^OMAC_WORKER_URL=//p' "$root/worker-linux/home/.local/state/omac/worker.env" 2>/dev/null)" = https://vps.example.ts.net ] || fail "worker-linux: not joined to the Core"
grep -q "installed as a worker" "$root/worker-linux/out" || fail "worker-linux: install.sh stops before the end"
run worker-linux omac doctor > "$root/worker-linux/doctor" 2>&1
grep -q "Worker" "$root/worker-linux/doctor" && ! grep -q "omac serve)" "$root/worker-linux/doctor" || fail "worker-linux: omac doctor is not a worker's: $(head -n 40 "$root/worker-linux/doctor")"

sandbox worker-nobus
stub "$root/worker-nobus/stubs" uname 'if [ "${1:-}" = -s ]; then echo Linux; else exec /usr/bin/uname "$@"; fi'
stub "$root/worker-nobus/stubs" node 'echo 18'
stub "$root/worker-nobus/stubs" systemctl 'echo "systemctl $*" >> "$SANDBOX/systemctl.log"; [ "$1" = --user ] && { echo "Failed to connect to bus: No medium found" >&2; exit 1; }; exit 0'
stub "$root/worker-nobus/stubs" loginctl 'case "$1" in show-user) echo no ;; enable-linger) echo "Could not enable linger: Access denied" >&2; exit 1 ;; esac'
# A bare machine: ~/.local/bin is not on its PATH, only on the installer's own once it put claude there.
ln -s "$(command -v curl)" "$root/worker-nobus/stubs/curl"
printf 'mkdir -p "$HOME/.local/bin"; printf "#!/bin/sh\\n" > "$HOME/.local/bin/claude"; chmod +x "$HOME/.local/bin/claude"\n' > "$root/worker-nobus/claude.sh"
bare_path="$root/worker-nobus/stubs:$root/worker-nobus/sys"
run worker-nobus env PATH="$bare_path" SHELL=/bin/bash OMAC_CLAUDE_INSTALL_URL="file://$root/worker-nobus/claude.sh" \
  bash "$root/worker-nobus/omac/install.sh" --worker https://vps.example.ts.net 0123abcd > "$root/worker-nobus/out" 2>&1 \
  && fail "worker-nobus: install.sh --worker succeeds with no systemd session"
grep -q "loginctl enable-linger ${USER:-omac}" "$root/worker-nobus/out" && grep -q "ssh ${USER:-omac}@" "$root/worker-nobus/out" \
  || fail "worker-nobus: install.sh does not say to log in over SSH and turn linger on: $(tail -n 5 "$root/worker-nobus/out")"
grep -q "enable --now" "$root/worker-nobus/systemctl.log" 2>/dev/null && fail "worker-nobus: systemctl enable is run with no bus"
grep -qs '\.local/bin' "$root"/worker-nobus/home/.bash* || fail "worker-nobus: ~/.local/bin is not put on the shell's PATH"
grep -q "open a new terminal to run omac" "$root/worker-nobus/out" || fail "worker-nobus: install.sh does not say omac needs a new terminal"
run worker-nobus omac worker install > "$root/worker-nobus/install" 2>&1 && fail "worker-nobus: omac worker install succeeds with no systemd session"
grep -q "loginctl enable-linger ${USER:-omac}" "$root/worker-nobus/install" || fail "worker-nobus: omac worker install does not say what to do: $(cat "$root/worker-nobus/install")"

sandbox worker-clone
stub "$root/worker-clone/stubs" git 'echo "git $*" >> "$SANDBOX/git.log"; case "$*" in *" rev-parse "*) echo gone ;; *" ls-remote "*) exit 2 ;; "clone "*) exit 1 ;; esac'
run worker-clone env OMAC_DIR="$root/worker-clone/dest" bash -s -- --worker https://vps.example.ts.net 0123abcd < "$root/worker-clone/omac/install.sh" > "$root/worker-clone/out" 2>&1
grep -q "clone -q -b main " "$root/worker-clone/git.log" || fail "worker-clone: a worker does not clone main: $(cat "$root/worker-clone/git.log")"
: > "$root/worker-clone/git.log"
run worker-clone env OMAC_DIR="$root/worker-clone/dest" bash -s < "$root/worker-clone/omac/install.sh" > "$root/worker-clone/out" 2>&1
grep -q "clone -q -b main https://github.com/getomac/omac.git " "$root/worker-clone/git.log" || fail "worker-clone: an install that is not a worker's does not clone main over HTTPS: $(cat "$root/worker-clone/git.log")"
mkdir -p "$root/worker-clone/dest/.git" && : > "$root/worker-clone/git.log"
run worker-clone env OMAC_DIR="$root/worker-clone/dest" bash -s < "$root/worker-clone/omac/install.sh" > "$root/worker-clone/out" 2>&1
grep -q "checkout -q main" "$root/worker-clone/git.log" || fail "worker-clone: a clone on a branch gone from origin stays on it: $(cat "$root/worker-clone/git.log")"

shared_stubs() {
  local box="$root/$1"
  mkdir -p "$box/state" "$box/sysroot/run/user/1001" "$box/sysroot/etc" "$box/sysroot/sys/fs/cgroup/user.slice/user-1001.slice/user@1001.service"
  : > "$box/cmd.log"
  rm -f "$box"/sys/tailscale "$box"/sys/chromium "$box"/sys/chromium-browser "$box"/sys/google-chrome "$box"/sys/google-chrome-stable "$box"/sys/brave-browser "$box"/sys/microsoft-edge
  printf '#!/bin/sh\necho "tailscale $*" >> "$SANDBOX/cmd.log"\n' > "$box/ts-stub"; chmod +x "$box/ts-stub"
  : > "$box/sysroot/run/user/1001/bus"
  echo "cpu memory pids" > "$box/sysroot/sys/fs/cgroup/user.slice/user-1001.slice/user@1001.service/cgroup.controllers"
  echo "other:100000:65536" > "$box/sysroot/etc/subuid"
  printf 'MemTotal:       16777216 kB\nMemAvailable:   10485760 kB\n' > "$box/meminfo"
  printf 'git\nsystemd\ndocker-ce\n' > "$box/state/pkgs"
  stub "$box/stubs" uname 'if [ "${1:-}" = -s ]; then echo Linux; else exec /usr/bin/uname "$@"; fi'
  stub "$box/stubs" id 'case "$*" in
  -u) echo 0 ;;
  "-u omac") [ -e "$SANDBOX/state/user" ] && echo 1001 || exit 1 ;;
  omac) [ -e "$SANDBOX/state/user" ] ;;
  "-nG omac") cat "$SANDBOX/state/groups" 2>/dev/null || echo omac ;;
  *) exec /usr/bin/id "$@" ;;
esac'
  stub "$box/stubs" getent 'echo "omac:x:1001:1001::$SANDBOX/home/omac:/bin/bash"'
  stub "$box/stubs" adduser 'echo "adduser $*" >> "$SANDBOX/cmd.log"; touch "$SANDBOX/state/user"'
  stub "$box/stubs" usermod 'echo "usermod $*" >> "$SANDBOX/cmd.log"
case "$1" in --add-subuids) echo "omac:100000:65536" >> "$SANDBOX/sysroot/etc/subuid" ;; --add-subgids) echo "omac:100000:65536" >> "$SANDBOX/sysroot/etc/subgid" ;; esac'
  stub "$box/stubs" deluser 'echo "deluser $*" >> "$SANDBOX/cmd.log"'
  stub "$box/stubs" nproc 'echo 8'
  stub "$box/stubs" visudo 'echo "visudo $*" >> "$SANDBOX/cmd.log"; grep -Eq "^omac ALL=\\(root\\) NOPASSWD: /usr/local/sbin/omac-tailscale-serve$|^#|^$" "$2"'
  stub "$box/stubs" install 'echo "install $*" >> "$SANDBOX/cmd.log"; m=$2; shift 6; exec /usr/bin/install -m "$m" "$@"'
  stub "$box/stubs" dpkg '[ "${1:-}" = --print-architecture ] && echo amd64'
  stub "$box/stubs" dpkg-query 'for last; do :; done
case "$*" in
  *Version*) echo "5:27.0.1-1" ;;
  *) grep -qx "$last" "$SANDBOX/state/pkgs" && printf "install ok installed" ;;
esac'
  stub "$box/stubs" apt-get 'echo "apt-get $*" >> "$SANDBOX/cmd.log"
[ "$1" = install ] || exit 0
shift
for arg; do case "$arg" in -*) ;; *.deb) printf "#!/bin/sh\nexit 0\n" > "$SANDBOX/stubs/google-chrome-stable"; chmod +x "$SANDBOX/stubs/google-chrome-stable" ;; *) name=${arg%%=*}; name=${name##*/}; echo "$name" >> "$SANDBOX/state/pkgs" ;; esac; done'
  stub "$box/stubs" loginctl 'echo "loginctl $*" >> "$SANDBOX/cmd.log"
case "$1" in
  show-user) [ -e "$SANDBOX/state/linger" ] && echo yes || echo no ;;
  enable-linger) touch "$SANDBOX/state/linger" ;;
  disable-linger) rm -f "$SANDBOX/state/linger" ;;
esac'
  stub "$box/stubs" systemctl 'echo "systemctl $*" >> "$SANDBOX/cmd.log"
case "$1" in
  show) case "$*" in
    *MemoryMax*) cat "$SANDBOX/state/MemoryMax" 2>/dev/null || echo infinity ;;
    *CPUQuota*) cat "$SANDBOX/state/CPUQuota" 2>/dev/null || echo infinity ;;
  esac ;;
  set-property) for arg; do case "$arg" in MemoryMax=*) echo "${arg#*=}" > "$SANDBOX/state/MemoryMax" ;; CPUQuota=*) echo "${arg#*=}" > "$SANDBOX/state/CPUQuota" ;; esac; done ;;
esac'
  stub "$box/stubs" runuser 'echo "runuser $*" >> "$SANDBOX/cmd.log"
case "$*" in
  *is-active*) [ -e "$SANDBOX/state/rootless" ] ;;
  *"enable --now docker"*) touch "$SANDBOX/state/rootless" ;;
  *"omac serve --url"*) echo "http://100.64.0.1:7685/?token=test" ;;
  *"omac doctor"*) exit 1 ;;
esac'
  stub "$box/stubs" infocmp '[ -e "$SANDBOX/state/terminfo" ] && exit 0
[ "$HOME" = /nonexistent ] && exit 1
echo "xterm-ghostty|ghostty,"'
  stub "$box/stubs" tic 'echo "tic $*" >> "$SANDBOX/cmd.log"; cat > /dev/null; touch "$SANDBOX/state/terminfo"'
  stub "$box/stubs" curl 'echo "curl $*" >> "$SANDBOX/cmd.log"
while [ $# -gt 0 ]; do
  case "$1" in -o) touch "$2"; exit 0 ;; esac
  last=$1; shift
done
case "$last" in
  *tailscale.com/install.sh) echo "cp \$SANDBOX/ts-stub \$SANDBOX/stubs/tailscale" ;;
  *) echo "exit 0" ;;
esac'
}

shared_run() {
  local box="$1"; shift
  run "$box" env OMAC_SYSROOT="$root/$box/sysroot" OMAC_MEMINFO="$root/$box/meminfo" TERM=xterm-ghostty \
    bash "$root/$box/omac/install.sh" --shared-vps --yes "$@"
}

sandbox shared
shared_stubs shared
shared_run shared > "$root/shared/out" 2>&1 || fail "shared: install.sh --shared-vps exits $?: $(tail -n 5 "$root/shared/out")"
log="$root/shared/cmd.log"
grep -q '^adduser --disabled-password' "$log" || fail "shared: the user is not created"
grep -q '^usermod --add-subuids 165536-231071 omac' "$log" || fail "shared: no subuid range after the existing ones"
grep -q '^loginctl enable-linger omac' "$log" || fail "shared: no linger"
grep -qx 'systemctl set-property user-1001.slice MemoryHigh=7372M MemoryMax=8G CPUQuota=400%' "$log" \
  || fail "shared: ceilings are not the free memory minus a margin and half the cores: $(grep set-property "$log")"
grep -q 'Ceilings for everything omac runs (user-1001.slice): MemoryMax=8G MemoryHigh=7372M, CPUQuota=400%' "$root/shared/out" || fail "shared: the ceilings are not shown before they are set"
grep -qx 'apt-get install -y docker-ce-rootless-extras=5:27.0.1-1' "$log" || fail "shared: rootless extras are not pinned to the system's docker-ce"
grep -E '^apt-get .*(docker\.io|docker-ce( |$)|containerd)' "$log" && fail "shared: a Docker package of the system is touched"
grep -E '^systemctl (stop|disable|mask|restart|reload|start) .*docker' "$log" && fail "shared: the system's docker.service is touched"
grep -E -- '-aG|gpasswd|--force' "$log" && fail "shared: a group or --force is used"
grep -q 'dockerd-rootless-setuptool.sh install' "$log" || fail "shared: rootless Docker is not set up"
grep -q 'enable --now docker' "$log" || fail "shared: rootless Docker is not started"
grep -q 'export DOCKER_HOST' "$log" || fail "shared: DOCKER_HOST is not written for the user"
grep -q '^tic -x -o '"$root/shared/sysroot"'/usr/share/terminfo -' "$log" || fail "shared: the admin's terminfo is not installed"
grep -q 'tailscale up --accept-dns=false' "$log" || fail "shared: tailscale is not started with --accept-dns=false"
grep -E 'tailscale.*(--operator|--ssh)' "$log" && fail "shared: tailscale is given --operator or --ssh"
grep -q '^visudo -cf ' "$log" || fail "shared: the sudoers rule is not checked by visudo"
sudoers="$root/shared/sysroot/etc/sudoers.d/omac-tailscale-serve"
helper="$root/shared/sysroot/usr/local/sbin/omac-tailscale-serve"
[ "$(grep -vc '^#' "$sudoers")" = 1 ] && grep -qx 'omac ALL=(root) NOPASSWD: /usr/local/sbin/omac-tailscale-serve' "$sudoers" || fail "shared: the sudoers rule is not a single line on the helper: $(cat "$sudoers")"
[ -x "$helper" ] || fail "shared: the helper is not installed"
grep -q 'omac config set OMAC_FRONT_HOST tailscale' "$log" || fail "shared: OMAC_FRONT_HOST is not set"
printf '#!/bin/sh\necho "$*" >> "%s/ts.calls"\n' "$root/shared" > "$root/shared/tsbin"; chmod +x "$root/shared/tsbin"; mkdir -p "$root/shared/hbin"; cp "$root/shared/tsbin" "$root/shared/hbin/tailscale"
sed "s#^PATH=.*#PATH=$root/shared/hbin:/usr/bin:/bin#" "$helper" > "$root/shared/helper.sh"
: > "$root/shared/ts.calls"
bash "$root/shared/helper.sh" on 28001 18001 && bash "$root/shared/helper.sh" off 28001 \
  && bash "$root/shared/helper.sh" on-https 28001 18001 && bash "$root/shared/helper.sh" off-https 28001 || fail "shared: the helper refuses its four forms"
[ "$(cat "$root/shared/ts.calls")" = "serve --bg --yes --http=28001 http://localhost:18001
serve --http=28001 off
serve --bg --yes --https=28001 http://localhost:18001
serve --https=28001 off" ] || fail "shared: the helper calls tailscale otherwise: $(cat "$root/shared/ts.calls")"
: > "$root/shared/ts.calls"
for refused in "down" "funnel 443" "on 28001 18001 --funnel" "on 28001 18001/../x" "on 28001 18001 18002" "on 28001 1" "on 443 18001" "on 18001 18001" "off 8443" "off 28001 extra" "on 28001 0x4651" "on -1 18001" "on-https 443 18001" "on-https 28001 18001 --funnel" "off-https 8443" "on-http 28001 18001" ""; do
  # shellcheck disable=SC2086
  bash "$root/shared/helper.sh" $refused 2>/dev/null && fail "shared: the helper accepts: $refused"
done
bash "$root/shared/helper.sh" on 28001 "18001 --funnel" 2>/dev/null && fail "shared: the helper accepts an argument with a space"
[ ! -s "$root/shared/ts.calls" ] || fail "shared: a refused call reached tailscale: $(cat "$root/shared/ts.calls")"
grep -q 'google-chrome-stable_current_amd64.deb' "$log" || fail "shared: no Chrome for the QA"
grep -q 'bash "$1/install.sh" --yes' "$log" || fail "shared: OMAC's installer does not run as the user"
grep -q 'Cockpit: http://100.64.0.1:7685' "$root/shared/out" || fail "shared: no cockpit address at the end"
grep -q 'tailscale serve --bg --https=[0-9]* http://100.64.0.1:7685' "$root/shared/out" || fail "shared: the tailscale serve command is not given to the admin"
grep -q 'gh auth login' "$root/shared/out" && grep -q '/login' "$root/shared/out" || fail "shared: the two commands left are not given"

cp "$log" "$root/shared/first.log"; : > "$log"
shared_run shared > "$root/shared/out2" 2>&1 || fail "shared: the second run exits $?: $(tail -n 5 "$root/shared/out2")"
grep -E '^(adduser|usermod|loginctl enable-linger|systemctl set-property|apt-get install|tic|install) ' "$log" && fail "shared: a second run changes what is there"
grep -q 'Rootless Docker already runs' "$root/shared/out2" || fail "shared: a second run sets rootless Docker up again"

sandbox shared-options
shared_stubs shared-options
shared_run shared-options --memory 4G --cpus 2 > "$root/shared-options/out" 2>&1 || fail "shared-options: exits $?"
grep -qx 'systemctl set-property user-1001.slice MemoryHigh=3686M MemoryMax=4G CPUQuota=200%' "$root/shared-options/cmd.log" || fail "shared-options: --memory and --cpus are not the ceilings"

sandbox shared-groups
shared_stubs shared-groups
touch "$root/shared-groups/state/user"; echo "omac docker" > "$root/shared-groups/state/groups"
shared_run shared-groups > "$root/shared-groups/out" 2>&1 && fail "shared-groups: a user of the docker group is accepted"
grep -q 'gives it the machine' "$root/shared-groups/out" || fail "shared-groups: no explanation for the docker group"
grep -E '^(usermod|systemctl|loginctl)' "$root/shared-groups/cmd.log" && fail "shared-groups: something changed before the refusal"

shared_run shared --uninstall > "$root/shared/out3" 2>&1 || fail "shared: --uninstall exits $?: $(tail -n 5 "$root/shared/out3")"
grep -q 'dockerd-rootless-setuptool.sh uninstall' "$root/shared/cmd.log" || fail "shared: rootless Docker is not uninstalled"
grep -q '^loginctl disable-linger omac' "$root/shared/cmd.log" || fail "shared: linger stays"
grep -q '^systemctl revert user-1001.slice' "$root/shared/cmd.log" || fail "shared: the ceilings stay"
grep -q '^deluser' "$root/shared/cmd.log" && fail "shared: --yes deleted the user"
grep -q 'deluser --remove-home omac' "$root/shared/out3" || fail "shared: no way to delete the user is given"

[ "$failures" -eq 0 ] || { echo "$failures failure(s); outputs in $root"; exit 1; }
echo "install.sh: ${on_mac:+a bare Mac (asked, --yes, omac doctor), a Mac worker, }a Mac without Homebrew, Linux, its screen, a server, a Linux worker and the shared VPS pass"
