# shellcheck shell=bash
# omac — `omac serve`: the cockpit over HTTP (the cockpit brick's server, packages/cockpit/core/server.ts, Node 24
# or newer, and the React front built into web/dist), for the iPad and any
# browser. Sourced by bin/omac. Design: docs/ARCHITECTURE.md « Le serveur HTTP ».
# The product's routes and what it starts beside are modules the server imports first (OMAC_SERVER_MODULES, paths
# from the checkout apart by spaces: omac's packages/code/core/routes.ts, packages/code/lib/project.sh).
#
# It listens on 127.0.0.1 unless told otherwise: OMAC_SERVE_HOST, --host, or
# --tailscale (this machine's Tailscale address); a Tailscale address the
# machine no longer has (it joined the tailnet again) stands for its current
# one. Never on every address: who
# reaches it types into the agents. Every request needs a device's token: each
# device has its own (`omac serve --pair NAME`), kept hashed in serve.devices,
# revoked alone (`--revoke NAME`) or all at once (`--new-token`). serve.token is
# the one kept as it is: the device default, this machine's own (its window,
# `omac serve --url`).
#
# On the Tailscale address it speaks HTTPS, with the certificate `tailscale
# cert` gives the MagicDNS name (serve.pem, renewed by the server every day): a
# browser runs the page's service worker (packages/cockpit/serve/web/sw.js) only over HTTPS.
# When the tailnet gives none, it stays on HTTP and says why in serve.tls.
#
# In a container (OMAC_CONTAINER, the Dockerfile) Tailscale runs in userspace
# beside it: the Tailscale address is no interface there, so it still listens on
# 127.0.0.1, where tailscaled hands the tailnet's connections, and keeps the
# MagicDNS name and its certificate for the address it shows.
#
# serve.commit holds the commit of OMAC_HOME it started on: the cockpit says
# when a pull left it behind (update.sh).

serve_token_file() { state_file serve.token; }
serve_devices_file() { state_file serve.devices; }
serve_used_file() { state_file serve.used; }
serve_pidfile() { state_file serve.pid; }
serve_url_file() { state_file serve.url; }
serve_listen_file() { state_file serve.listen; }
serve_cert_file() { state_file serve.pem; }
serve_tls_file() { state_file serve.tls; }
serve_commit_file() { state_file serve.commit; }

# What `omac mcp` needs of the cockpit (OMAC_HOOKS_MCP_ENV, packages/conversation/lib/mcp.sh): its token, for cockpit_action.
serve_mcp_env() { export OMAC_SERVE_TOKEN_FILE; OMAC_SERVE_TOKEN_FILE=$(serve_token_file); }
OMAC_HOOKS_MCP_ENV="${OMAC_HOOKS_MCP_ENV:-} serve_mcp_env"

serve_running() {
  local pid="" file; file=$(serve_pidfile)
  [ ! -f "$file" ] || read -r pid < "$file" 2>/dev/null
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || return 1
  case "$(ps -p "$pid" -o command= 2>/dev/null)" in *core/server.ts*|*"omac serve"*) return 0 ;; esac
  return 1
}

# The real omac serve started with a preview's environment (#1364): no
# scheduler, usage or GitHub sync of its own.
serve_runs_as_preview() {
  local pid="" file; file=$(serve_pidfile)
  [ ! -f "$file" ] || read -r pid < "$file" 2>/dev/null
  serve_running || return 1
  if [ -r "/proc/$pid/environ" ]; then
    tr '\0' '\n' < "/proc/$pid/environ" | grep -qx 'OMAC_SERVE_DEV=1'
  else
    ps eww -o command= -p "$pid" 2>/dev/null | grep -q 'OMAC_SERVE_DEV=1'
  fi
}

# web_build [--force] [CHECKOUT]: builds the React front (web/, Vite) into
# CHECKOUT/web/dist (OMAC_HOME by default), only when web/ changed since the
# last build (web/build.sh). The cockpit is that build: omac serve does not
# start without it.
web_build() {
  local force="" checkout="${OMAC_HOME}"
  [ "${1:-}" = --force ] && { force=--force; shift; }
  [ -n "${1:-}" ] && checkout="$1"
  [ -f "$checkout/web/build.sh" ] || return 0
  serve_node_ready || { echo "omac: the cockpit needs Node 24 or newer ($(pkg_hint node))" >&2; return 1; }
  command -v npm >/dev/null 2>&1 || { echo "omac: the cockpit needs npm to build its front ($(pkg_hint node))" >&2; return 1; }
  "$checkout/web/build.sh" $force >/dev/null \
    || { echo "omac: the cockpit's front did not build: $checkout/web/build.sh --force says why" >&2; return 1; }
}

# SERVE_SERVER: OMAC Core from CHECKOUT, once its packages are in and its front is built, the modules of
# OMAC_SERVER_MODULES imported first (node --import), from that checkout.
# serve_pick_server CHECKOUT dev: a preview, whose front is Vite's (packages/cockpit/core/devFront.ts) instead of a
# build, and whose Core restarts by itself only when a file under core/ changes (not on Vite's
# temporary config bundle in node_modules, which would restart it in a loop).
# When installing or building again fails, it starts on the packages and the front already
# there, if any: the cockpit stays reachable to say what went wrong and to go back.
serve_pick_server() {
  local checkout="$1" module modules=()
  serve_node_ready || { echo "omac serve needs Node 24 or newer ($(pkg_hint node))" >&2; return 1; }
  core_deps "$checkout" || { [ -d "$checkout/node_modules" ] || return 1; echo "omac serve: starting on the packages installed before" >&2; }
  for module in ${OMAC_SERVER_MODULES:-}; do modules+=(--import "$checkout/$module"); done
  if [ "${2:-}" = dev ]; then
    SERVE_SERVER=("$(command -v node)" --disable-warning=ExperimentalWarning --watch-path="$checkout/packages" --watch-preserve-output ${modules[@]+"${modules[@]}"} "$checkout/packages/cockpit/core/server.ts")
    return 0
  fi
  web_build "$checkout" || { [ -f "$checkout/web/dist/index.html" ] || return 1; echo "omac serve: serving the front built before" >&2; }
  SERVE_SERVER=("$(command -v node)" --disable-warning=ExperimentalWarning ${modules[@]+"${modules[@]}"} "$checkout/packages/cockpit/core/server.ts")
}

serve_secret() { od -An -N20 -tx1 /dev/urandom | tr -d ' \n'; }
serve_hash() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -d' ' -f1; }

# serve.devices, one line per device: NAME<TAB>sha256 of its token<TAB>added.
# the server reads it again when it changes; it never writes it (serve.used, the
# last use of each device, is its own).
serve_add_device() {
  local name="$1" token="$2" role="${3:-}" file; file="$(serve_devices_file)"
  ( umask 077
    { awk -F'\t' -v n="$name" '$1 != n' "$file" 2>/dev/null
      printf '%s\t%s\t%s%s\n' "$name" "$(printf '%s' "$token" | serve_hash)" "$(date +%F)" "${role:+$'\t'$role}"; } > "$file.new" ) \
    && mv "$file.new" "$file"
}

serve_remove_device() {
  local file; file="$(serve_devices_file)"
  ( umask 077; awk -F'\t' -v n="$1" '$1 != n' "$file" > "$file.new" ) && mv "$file.new" "$file"
}

serve_device_hash() { awk -F'\t' -v n="$1" '$1 == n { print $2 }' "$(serve_devices_file)" 2>/dev/null; }

# The token of the device default, made when missing. Before devices there was
# only this one: kept, and named default, it disconnects no one.
serve_token() {
  local file; file="$(serve_token_file)"
  if [ ! -s "$file" ]; then
    ( umask 077; serve_secret > "$file" )
    serve_add_device default "$(cat "$file")"
  elif [ ! -e "$(serve_devices_file)" ]; then
    serve_add_device default "$(cat "$file")"
  fi
  cat "$file"
}

# A device of its own, named: a link no other device's revocation touches. Its
# token is shown this once; serve.devices keeps only its hash. A worker (omac worker pair,
# #1155) is a device of a fourth column, worker: its token opens /api/worker/* and nothing else.
serve_pair() {
  local name="$1" role="${2:-}" url token
  case "$name" in ''|[!A-Za-z0-9]*|*[!A-Za-z0-9\ ._-]*)
    echo "omac serve: a device's name starts with a letter or a digit, then letters, digits, spaces, . _ -" >&2; return 1 ;;
  esac
  [ "${#name}" -le 40 ] || { echo "omac serve: a device's name has 40 characters at most" >&2; return 1; }
  serve_running && url=$(serve_refresh_url) || { echo "omac serve is not running" >&2; return 1; }
  serve_token >/dev/null
  [ -z "$(serve_device_hash "$name")" ] || { echo "omac serve: $name is paired already (omac serve --revoke $name first)" >&2; return 1; }
  token=$(serve_secret)
  serve_add_device "$name" "$token" "$role"
  printf '%s#token=%s\n' "${url%%#*}" "$token"
}

# A worker's token (omac worker pair NAME, OMAC_HOOKS_WORKER_PAIR): a device of role worker, which opens /api/worker/* alone.
serve_pair_worker() { serve_pair "$1" worker; }
OMAC_HOOKS_WORKER_PAIR="${OMAC_HOOKS_WORKER_PAIR:-} serve_pair_worker"

# The devices: NAME<TAB>added<TAB>last use, never before its first request.
serve_devices() {
  local name hash added role used
  serve_token >/dev/null
  while IFS=$'\t' read -r name hash added role; do
    used=$(awk -F'\t' -v h="$hash" '$1 == h { print $2 }' "$(serve_used_file)" 2>/dev/null)
    printf '%s\t%s\t%s%s\n' "$name" "$added" "${used:-never}" "${role:+$'\t'$role}"
  done < "$(serve_devices_file)"
}

# One device out: its next request is refused, its open streams close, its
# notifications stop; the others keep theirs. default, revoked, gets a new
# token at once, with the subscriptions made before devices had names.
serve_revoke() {
  local name="$1" hash
  serve_token >/dev/null
  hash=$(serve_device_hash "$name")
  [ -n "$hash" ] || { echo "omac serve: no device named $name (omac serve --devices)" >&2; return 1; }
  serve_remove_device "$name"
  if [ "$name" = default ]; then
    phone_webpush drop "$hash" ""
    serve_new_default
  else
    phone_webpush drop "$hash"
  fi
  phone_apns drop "$hash"
  echo "$name is revoked: its link no longer opens the cockpit."
}

# On a Mac, omac may run the app's own program (/Applications): started by a service, it opens its window instead of
# answering unless told it is the command line (tailscale.com/docs/reference/tailscale-cli).
export TAILSCALE_BE_CLI=1
serve_tailscale_bin() {
  command -v tailscale || { [ -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ] && echo /Applications/Tailscale.app/Contents/MacOS/Tailscale; }
}

serve_tailscale_ip() {
  local ts
  ts=$(serve_tailscale_bin) || { echo "omac serve: Tailscale is not installed" >&2; return 1; }
  "$ts" ip -4 2>/dev/null | head -n 1 | grep . || { echo "omac serve: Tailscale is not connected" >&2; return 1; }
}

# This machine's MagicDNS name when HOST is its Tailscale address: the iPad
# reaches it by name, as it does the monitoring hub.
serve_tailscale_name() {
  local ts
  ts=$(serve_tailscale_bin) || return 1
  [ "$("$ts" ip -4 2>/dev/null | head -n 1)" = "$1" ] || return 1
  "$ts" status --json 2>/dev/null | jq -r '.Self.DNSName // empty' | sed 's/\.$//' | grep .
}

# Why the tailnet gives this machine no certificate, empty when it does.
serve_tls_missing() {
  local ts status
  ts=$(serve_tailscale_bin) || { echo "Tailscale is not installed"; return; }
  status=$("$ts" status --json 2>/dev/null) || { echo "Tailscale is not connected"; return; }
  [ "$(jq -r '.CurrentTailnet.MagicDNSEnabled // false' <<<"$status")" = true ] || { echo "MagicDNS is off in the tailnet"; return; }
  [ "$(jq -r '.CertDomains // [] | length' <<<"$status")" -gt 0 ] || echo "HTTPS certificates are off in the tailnet"
}

# The certificate and its key for NAME, in one file readable by you only: on
# stdout, which the sandboxed Tailscale of the Mac App Store can write too.
# Asked again, tailscale gives the one it keeps until it is close to expiry.
serve_cert() {
  local name="$1" ts file tmp
  ts=$(serve_tailscale_bin) || return 1
  file="$(serve_cert_file)"; tmp="$file.tmp"
  ( umask 077; "$ts" cert --cert-file - --key-file - "$name" > "$tmp" 2>"$tmp.err" ) && grep -q 'PRIVATE KEY' "$tmp" \
    || { tail -n 2 "$tmp.err" >&2; rm -f "$tmp" "$tmp.err"; return 1; }
  rm -f "$tmp.err"
  mv "$tmp" "$file"
}

# HTTPS for NAME, the MagicDNS name: the certificate in serve.pem, or why not
# in serve.tls (omac doctor reads it).
serve_tls() {
  local name="$1" missing error
  missing=$(serve_tls_missing)
  if [ -z "$missing" ]; then
    error=$(serve_cert "$name" 2>&1) && { rm -f "$(serve_tls_file)"; return 0; }
    missing="tailscale cert failed: ${error:-no certificate}"
    on_linux && case "$error" in *ermission*|*denied*|*operator*) missing+=" ($(serve_relay_hint "${OMAC_SERVE_PORT:-7685}"), then restart omac serve)" ;; esac
  fi
  printf '%s\n' "$missing" > "$(serve_tls_file)"
  echo "omac serve: HTTP only, $missing" >&2
  return 1
}

serve_url() {
  local host="$1" port="$2" scheme="${3:-http}" public
  public=$(serve_public_base "$host" "$port")
  if [ -n "$public" ]; then printf '%s/#token=%s' "$public" "$(serve_token)"; return; fi
  case "$host" in *:*) host="[$host]" ;; esac
  printf '%s://%s:%s/#token=%s' "$scheme" "$host" "$port" "$(serve_token)"
}

# The addresses a relay's target may name for this server: the host asked,
# the Tailscale IP, the MagicDNS name, loopback.
serve_relay_hosts() {
  local ts
  printf '%s\n' "$1" 127.0.0.1 localhost
  ts=$(serve_tailscale_bin) || return 0
  "$ts" ip -4 2>/dev/null | head -n 1
  "$ts" status --json 2>/dev/null | jq -r '.Self.DNSName // empty' 2>/dev/null | sed 's/\.$//'
}

# The relay tailscale serve has for omac serve at HOST:PORT, one line
# "https://PUBLIC<TAB>TARGET" (TARGET http:// or https://, by IP or name); empty
# when none does. tailscale serve status needs no operator.
serve_relay_entry() {
  local host="$1" port="$2" ts hosts
  ts=$(serve_tailscale_bin) || return 0
  hosts=$(serve_relay_hosts "$host" | grep . | sed 's/[.]/\\./g' | paste -sd'|' -)
  "$ts" serve status --json 2>/dev/null | jq -r --arg hosts "$hosts" --arg port "$port" '
    (.Web // {}) | to_entries[]
    | (.value.Handlers["/"].Proxy // "") as $proxy
    | select($proxy | test("^https?(\\+insecure)?://(" + $hosts + "):" + $port + "/?$"))
    | "https://" + (.key | sub(":443$"; "")) + "\t" + $proxy' 2>/dev/null | head -n 1
}

# The target of a `tailscale serve` relay to omac serve when omac serve listens
# on HOST, an address other than loopback: the double door (the tailnet reaches
# the port directly, in HTTP, beside the relay's HTTPS). Empty otherwise.
serve_double_door() {
  case "$1" in 127.*|localhost|::1|"") return 0 ;; esac
  serve_relay_entry "$1" "$2" | cut -f2
}

# The https address of the `tailscale serve` relay that hands "/" to omac serve,
# without a trailing slash; empty when none does.
serve_relay_base() {
  serve_relay_entry "$1" "$2" | cut -f1
}

# What the cockpit announces as its own address: OMAC_SERVE_PUBLIC_URL, else
# the relay tailscale serve detected.
serve_public_base() {
  local configured="${OMAC_SERVE_PUBLIC_URL:-}"
  configured="${configured%/}"
  case "$configured" in http://?*|https://?*) printf '%s' "$configured"; return ;; esac
  serve_relay_base "$1" "$2"
}

# Another device reaches omac serve, which listens on HOST:PORT: through a relay, or on an address that is not loopback.
serve_reachable() {
  [ -n "$(serve_public_base "$1" "$2")" ] && return 0
  case "$1" in 127.*|localhost|::1|"") return 1 ;; esac
}

# The first port of 443, 8443 and 10443 that no `tailscale serve` relay holds, 443 left to a reverse proxy that listens on
# it; empty when they are all taken: a relay already there is never replaced.
serve_https_port() {
  local ts="$1" taken port
  taken=$("$ts" serve status --json 2>/dev/null | jq -r '((.TCP // {}) | keys[]), ((.Web // {}) | keys[] | sub(".*:"; ""))' 2>/dev/null)
  command -v ss >/dev/null 2>&1 && taken+=$'\n'$(ss -ltnH 2>/dev/null | awk '{ sub(/.*:/, "", $4); if ($4 == 443) print $4 }')
  for port in 443 8443 10443; do
    grep -qx "$port" <<< "$taken" || { printf '%s' "$port"; return 0; }
  done
  return 1
}

# ---- A phone linked from the cockpit (#2096, packages/cockpit/core/phoneLink.ts), KEY<TAB>VALUE lines.
#
# `omac serve --phone-status`: whether a phone can reach this omac. state: ready (url, and secure when it is https: the
# address it already has, whatever gave it), absent (no Tailscale), stopped, signed-out, consent (the tailnet gives no
# HTTPS yet), address (all is there but the relay); account and machine, as Tailscale names them, once it is connected.
serve_phone_status() {
  local url host port ts status backend
  serve_running && url=$(serve_refresh_url) || { echo "omac serve is not running" >&2; return 1; }
  url="${url%%#*}"
  read -r host port _ < "$(serve_listen_file)" 2>/dev/null
  if ts=$(serve_tailscale_bin); then
    status=$("$ts" status --json 2>/dev/null)
    backend=$(jq -r '.BackendState // empty' <<< "$status" 2>/dev/null)
  fi
  [ "${backend:-}" != Running ] || jq -r '
    (.User[(.Self.UserID // 0) | tostring].LoginName // "" | select(. != "" and . != "tagged-devices") | "account\t" + .),
    (.Self.DNSName // "" | split(".")[0] | select(. != "") | "machine\t" + .)' <<< "$status" 2>/dev/null
  if serve_reachable "$host" "$port"; then
    printf 'state\tready\nurl\t%s\n' "$url"
    case "$url" in https://*) printf 'secure\t1\n' ;; esac
    return 0
  fi
  if [ -z "$ts" ]; then echo $'state\tabsent'
  elif [ "${backend:-}" = NeedsLogin ] || [ "${backend:-}" = NeedsMachineAuth ]; then echo $'state\tsigned-out'
  elif [ "${backend:-}" != Running ]; then echo $'state\tstopped'
  elif [ -n "$(serve_tls_missing)" ]; then echo $'state\tconsent'
  else echo $'state\taddress'; fi
}

# `omac serve --phone-address`: the relay `tailscale serve` keeps in front of omac serve, which stays on 127.0.0.1: its
# https address on the tailnet, nobody else's, without a restart. Then --phone-status; or consent with the page where the
# tailnet's owner allows it, denied with the command an admin runs, failed with why. Never funnel, never --operator.
serve_phone_address() {
  local status state ts host port https out page seconds=30
  status=$(serve_phone_status) || return 1
  state=$(awk -F'\t' '$1 == "state" { print $2 }' <<< "$status")
  case "$state" in address) ;; consent) seconds=6 ;; *) printf '%s\n' "$status"; return 0 ;; esac
  ts=$(serve_tailscale_bin)
  read -r host port _ < "$(serve_listen_file)"
  status=$(grep -v $'^state\t' <<< "$status")
  if ! https=$(serve_https_port "$ts"); then
    printf '%s\nstate\tfailed\nreason\ttailscale serve already uses ports 443, 8443 and 10443\n' "$status"
    return 0
  fi
  # Without the tailnet's consent, tailscale prints its page then waits for it: stopped there, the cockpit asks again.
  if out=$(qa_timed "${SERVE_TS_SECONDS:-$seconds}" "$ts" serve --bg --https="$https" "http://$host:$port" 2>&1 < /dev/null); then
    serve_phone_status
    return
  fi
  printf '%s\n' "$status"
  page=$(grep -Eo 'https://login\.tailscale\.com/[^[:space:]]+' <<< "$out" | head -n 1)
  if [ -n "$page" ] || [ "$state" = consent ]; then
    printf 'state\tconsent\npage\t%s\n' "${page:-https://login.tailscale.com/admin/dns}"
  else
    case "$out" in
      *enied*|*ermission*|*operator*|*sudo*)
        printf 'state\tdenied\ncommand\tsudo tailscale serve --bg --https=%s http://%s:%s\n' "$https" "$host" "$port" ;;
      *) printf 'state\tfailed\nreason\t%s\n' "$(grep -v '^[[:space:]]*$' <<< "$out" | tail -n 1 | tr '\t' ' ')" ;;
    esac
  fi
}

# The command an admin runs for HTTPS without giving the agents' user Tailscale
# (--operator would let it take the machine's tailscaled down): 443, or 8443
# when something else holds 443 (a reverse proxy).
serve_relay_hint() {
  local port="$1" https=443 target
  command -v ss >/dev/null 2>&1 && ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq '[:.]443$' && https=8443
  case "${OMAC_SERVE_HOST:-127.0.0.1}" in
    127.*) target=127.0.0.1 ;;
    *) target=$(serve_tailscale_ip 2>/dev/null || echo "<tailscale ip>") ;;
  esac
  printf 'as an admin: tailscale serve --bg --https=%s http://%s:%s' "$https" "$target" "$port"
}

# This machine's window: the address of omac serve on this machine, its token in
# the fragment. Started where OMAC_SERVE_HOST says when it is not running, on
# 127.0.0.1 when it cannot listen there (Tailscale down); on the Tailscale
# address it serves the app as well, by its name over HTTPS (the certificate
# is the name's).
# omac serve --stop: kills the tracked server and waits, up to 40 seconds, for
# it to exit (it lets the action under way end, 30 seconds at most, #1950), so that a start right after finds its port free.
serve_stop() {
  local pid waited=0
  pid=$(cat "$(serve_pidfile)" 2>/dev/null)
  if serve_running; then
    kill "$pid" 2>/dev/null
    while kill -0 "$pid" 2>/dev/null && [ "$waited" -lt 200 ]; do sleep 0.2; waited=$((waited + 1)); done
    if kill -0 "$pid" 2>/dev/null; then echo "omac serve: pid $pid did not stop within 40 seconds" >&2; return 1; fi
  fi
  rm -f "$(serve_pidfile)" "$(serve_url_file)" "$(serve_listen_file)"
}

# The process listening on port $1, as "pid N (command)", for the error of a
# start that found the port taken; nothing when lsof is missing or none does.
serve_port_holder() {
  local pid command_line command_name
  command -v lsof >/dev/null 2>&1 || return 0
  pid=$(lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -n 1)
  [ -n "$pid" ] || return 0
  command_line=$(ps -p "$pid" -o args= 2>/dev/null)
  read -r command_name _ <<<"$command_line"
  echo "omac serve: port $1 is held by pid $pid (${command_name##*/})"
  return 0
}

serve_local_url() {
  local listen host port
  serve_running || serve_node_ready || { echo "node not found (Node 24 or newer): $(pkg_hint node), or link node into ~/.local/bin/node"; return 1; }
  serve_running || "$OMAC_HOME/bin/omac" serve --start >/dev/null 2>&1 \
    || "$OMAC_HOME/bin/omac" serve --start --host 127.0.0.1 >/dev/null || return 1
  listen=$(cat "$(serve_listen_file)" 2>/dev/null)
  read -r host port _ <<<"$listen"
  case "$listen" in ''|*' https') cat "$(serve_url_file)"; echo; return ;; esac
  case "$host" in *:*) host="[$host]" ;; esac
  printf 'http://%s:%s/#token=%s\n' "$host" "$port" "$(serve_token)"
}

# The address at which this machine reaches its own omac serve, without a trailing slash.
serve_own_base() {
  local host port scheme base
  read -r host port scheme < "$(serve_listen_file)" 2>/dev/null && [ -n "$port" ] || { echo "omac serve: no address in $(serve_listen_file)" >&2; return 1; }
  if [ "$scheme" = https ]; then
    base=$(cat "$(serve_url_file)" 2>/dev/null); base="${base%%#*}"; base="${base%/}"
  else
    case "$host" in ''|0.0.0.0) host=127.0.0.1 ;; ::) host='[::1]' ;; *:*) host="[$host]" ;; esac
    base="http://$host:$port"
  fi
  printf '%s' "$base"
}

# serve_api METHOD ROUTE [JSON]: one request to this machine's omac serve as its device default, for the bash that asks the
# Core (#1201): the answer's body on stdout, failing when the server is not running or answers no 2xx. The token goes
# through curl's stdin, never an argv that ps shows.
serve_api() {
  local method="$1" route="$2" body="${3:-}" base out code
  serve_running || { echo "omac serve is not running: omac serve --start" >&2; return 1; }
  base=$(serve_own_base) || return 1
  out=$(printf 'Authorization: Bearer %s\n' "$(serve_token)" \
    | curl -sS -m "${SERVE_API_TIMEOUT:-60}" -X "$method" -H @- -H 'Content-Type: application/json' ${body:+--data-binary "$body"} -w $'\n%{http_code}' "$base$route" 2>&1) \
    || { echo "omac serve did not answer: ${out##*$'\n'}" >&2; return 1; }
  code="${out##*$'\n'}"; out="${out%$'\n'*}"
  printf '%s\n' "$out"
  case "$code" in 2??) return 0 ;; *) return 1 ;; esac
}

# serve_act_wait BODY WHAT [WAIT]: a verb of the Core asked (POST /api/act with BODY), followed until its job ends, WAIT
# seconds at most (SERVE_ACT_POLL between two looks); a verb the Core answers at once, its answer. What the job said on
# stdout, the Core's refusal or the job's reason on stderr when it failed; WHAT names the action in the messages of omac's own.
serve_act_wait() {
  local body="$1" what="$2" wait="${3:-1900}" answer id seen state reason output deadline
  if ! answer=$(serve_api POST /api/act "$body"); then
    reason=$(jq -r '.error // .output // empty' <<< "$answer" 2>/dev/null)
    echo "${reason:-the Core did not take $what}" >&2
    return 1
  fi
  id=$(jq -r '.job.id // empty' <<< "$answer")
  if [ -z "$id" ]; then
    output=$(jq -r '.output // empty' <<< "$answer" 2>/dev/null)
    [ "$(jq -r '.ok' <<< "$answer" 2>/dev/null)" = true ] || { echo "${output:-the Core did not take $what: $answer}" >&2; return 1; }
    [ -z "$output" ] || printf '%s\n' "$output"
    return 0
  fi
  deadline=$((SECONDS + wait))
  while [ "$SECONDS" -lt "$deadline" ]; do
    seen=$(serve_api GET /api/jobs | jq -r --arg id "$id" '.jobs[] | select(.id == $id) | [.state, (.reason // ""), (.output // "")] | map(gsub("[\u001f\n]"; " ")) | join("\u001f")')
    [ -n "$seen" ] || { echo "the Core's job $id of $what is gone" >&2; return 1; }
    IFS=$'\x1f' read -r state reason output <<< "$seen"
    case "$state" in
      running) sleep "${SERVE_ACT_POLL:-2}" ;;
      done) printf '%s\n' "$output"; return 0 ;;
      *) echo "${reason:-$what $state}" >&2; return 1 ;;
    esac
  done
  echo "the Core's $what did not end in time" >&2
  return 1
}

serve_show_url() {
  local url=""
  serve_running && url=$(serve_refresh_url) || { echo "omac serve is not running" >&2; return 1; }
  serve_print_url "$url"
}

# The address told at the start: whole on a terminal, without its token elsewhere (systemd's journal, a log).
serve_announce() {
  local url
  if [ -t 1 ]; then serve_show_url; return; fi
  url=$(serve_refresh_url) || return 1
  printf '%s\n' "${url%%#*}"
}

# serve.url again when a relay appeared since the start: the address follows it,
# no restart. A relay that went leaves it until the next start.
serve_refresh_url() {
  local url host port scheme public fresh
  url=$(cat "$(serve_url_file)" 2>/dev/null) || return 1
  read -r host port scheme < "$(serve_listen_file)" 2>/dev/null
  public=$(serve_public_base "$host" "$port")
  if [ -n "$public" ] && [ "${url%%#*}" != "$public/" ]; then
    fresh=$(serve_url "$host" "$port" "${scheme:-http}")
    ( umask 077; printf '%s' "$fresh" > "$(serve_url_file)" )
    url="$fresh"
  fi
  printf '%s\n' "$url"
}

serve_print_url() {
  printf '%s\n' "$1"
  command -v qrencode >/dev/null 2>&1 && [ -t 1 ] && qrencode -t ANSIUTF8 "$1"
  return 0
}

# NAME paired, its address as a QR code in a window, for a phone's camera:
# from the chat or a launcher, where no terminal would draw it. Never default's
# (this Mac's): a phone sharing it would be cut off with the Mac. The image
# holds the token: kept in the state dir, readable by you only.
serve_show_qr() {
  local name="$1" url file
  [ -n "$name" ] || { echo "omac serve --qr pairs a device: name it (omac serve --qr iPhone)" >&2; return 1; }
  command -v qrencode >/dev/null 2>&1 || { echo "omac serve --qr needs qrencode (pacman -S qrencode, brew install qrencode)" >&2; return 1; }
  url=$(serve_pair "$name") || return 1
  file="$(state_file serve-qr.png)"
  ( umask 077; qrencode -s 10 -m 2 -o "$file" "$url" ) || { serve_remove_device "$name"; return 1; }
  if on_linux; then ( nohup xdg-open "$file" >/dev/null 2>&1 & ) else open "$file"; fi
  echo "The QR code of $name is open: scan it with the phone (on Tailscale), then add the page to its home screen. omac serve --revoke $name takes it back."
}

# What Settings › Share to device shows for NAME, paired, KEY<TAB>VALUE: the
# address that opens the cockpit signed in as NAME, its QR code (an SVG,
# base64) when qrencode is there, and local when it listens where no other
# device reaches it.
serve_share() {
  local url host
  url=$(serve_pair "$1") || return 1
  printf 'url\t%s\n' "$url"
  local port
  read -r host port _ < "$(serve_listen_file)" 2>/dev/null
  case "$host" in 127.*|localhost|::1) [ -n "$(serve_public_base "$host" "$port")" ] || printf 'local\t1\n' ;; esac
  command -v qrencode >/dev/null 2>&1 \
    && printf 'qr\t%s\n' "$(qrencode -t SVG -m 2 -o - "$url" | base64 | tr -d '\n')"
  return 0
}

# A new token for default. A running server reads it at its next request
# (the server); its address takes it at once.
serve_new_default() {
  local url
  rm -f "$(serve_token_file)"; serve_token >/dev/null
  serve_running && url=$(cat "$(serve_url_file)" 2>/dev/null) || return 0
  ( umask 077; printf '%s#token=%s' "${url%%#*}" "$(serve_token)" > "$(serve_url_file)" )
}

# Every device revoked at once, their notifications with them: each one pairs
# again, and default has a new token.
serve_new_token() {
  rm -f "$(serve_devices_file)" "$(serve_used_file)" "$(state_file webpush.tsv)" "$(state_file apns.tsv)"
  serve_new_default
  echo "Every device is revoked: pair each one again (omac serve --pair NAME)."
}

# A worktree's preview (PROJECT_DEV="bin/omac serve --dev"): the server and web
# app of the checkout that runs it, on 127.0.0.1, against the installed omac, its
# state and its token. Its port is the one omac keeps for the worktree's front
# (PORT, exported by project_dev_cmd), held strictly: a preview never takes the
# port of the main checkout's front or of another worktree's, and the relay, the
# tailnet and the cockpit find it where omac put it. Without PORT (run by hand),
# the first free port from 3000. It leaves the pid, url and listen files of the
# real omac serve alone, and its base too (OMAC_SERVE_DEV): no migration, no job
# stored or resumed, no GitHub sync, usage or scheduler of its own (#593).
serve_dev() {
  local checkout port=3000 tries=20
  checkout=$(cd "$(dirname "$0")/.." && pwd -P)
  case "${PORT:-}" in ''|*[!0-9]*) ;; *) port="$PORT" tries=1 ;; esac
  serve_pick_server "$checkout" dev || return 1
  serve_token >/dev/null
  hooks_run OMAC_HOOKS_SERVE_START
  OMAC_SERVE_DEV=1 OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_SERVE_STATE=$(state_dir) \
    OMAC_SERVE_TOKEN_FILE=$(serve_token_file) OMAC_SERVE_PORT_TRIES="$tries" \
    exec "${SERVE_SERVER[@]}" 127.0.0.1 "$port"
}

cmd_serve() {
  omac_path
  local host="${OMAC_SERVE_HOST:-127.0.0.1}" port="${OMAC_SERVE_PORT:-7685}" background="" scheme address url start_lock listen
  while [ $# -gt 0 ]; do
    case "$1" in
      --status)
        if serve_running; then echo "omac serve is running (pid $(cat "$(serve_pidfile)")): $(cut -d'#' -f1 "$(serve_url_file)")"
        else echo "omac serve is not running"; return 1; fi
        return ;;
      --stop) serve_stop; return ;;
      --url) serve_show_url; return ;;
      --qr) serve_show_qr "${2:-}"; return ;;
      --local) serve_local_url; return ;;
      --cert) serve_cert "${2:-}"; return ;;
      --share) serve_share "${2:-}"; return ;;
      --phone-status) serve_phone_status; return ;;
      --phone-address) serve_phone_address; return ;;
      --pair)
        url=$(serve_pair "${2:-}") || return 1
        serve_print_url "$url"
        echo "Shown this once: open it on ${2}. omac serve --revoke ${2} takes it back." >&2
        return ;;
      --devices) serve_devices; return ;;
      --revoke) serve_revoke "${2:-}"; return ;;
      --new-token) serve_new_token; return ;;
      --start) background=1 ;;
      --dev) background=dev ;;
      --host) host="${2:-}"; shift ;;
      --port) port="${2:-}"; shift ;;
      --tailscale) host=$(serve_tailscale_ip) || return 1 ;;
      -h|--help)
        echo "usage: omac serve [--start | --dev] [--host ADDR | --tailscale] [--port N] | --stop | --status | --url | --local | --cert NAME" >&2
        echo "       omac serve --pair NAME | --qr NAME | --share NAME | --devices | --revoke NAME | --new-token" >&2
        echo "       omac serve --phone-status | --phone-address" >&2
        return 0 ;;
      *) echo "omac serve: unknown option $1 (omac serve --help)" >&2; return 1 ;;
    esac
    shift
  done
  case "$port" in ''|*[!0-9]*) echo "omac serve: --port takes a number" >&2; return 1 ;; esac
  [ "$background" = dev ] && { serve_dev; return; }
  unset OMAC_SERVE_DEV OMAC_SERVE_STATE OMAC_SERVE_BIN OMAC_SERVE_PORT_TRIES
  if service_needs_graphical_session; then
    service_start_graphical serve --start --host "$host" --port "$port" || return 1
    serve_running || { echo "omac serve failed to start in the graphical session: see $(state_file serve.log)" >&2; return 1; }
    serve_announce
    return
  fi
  serve_pick_server "$OMAC_HOME" || return 1
  start_lock="$(serve_pidfile).lock"
  lock_take "$start_lock" 30 || { echo "omac serve is already starting" >&2; return 1; }
  serve_running && { lock_drop "$start_lock"; echo "omac serve is already running: omac serve --url" >&2; return 1; }
  serve_token >/dev/null
  hooks_run OMAC_HOOKS_SERVE_START
  if [ -n "${OMAC_SERVE_TAILSCALE_USERS:-}" ]; then
    in_container && { lock_drop "$start_lock"; echo "omac serve: OMAC_SERVE_TAILSCALE_USERS does not work in a container: tailscaled hands the tailnet's connections to 127.0.0.1 without the identity header" >&2; return 1; }
    case "$host" in 127.0.0.1) ;; *) lock_drop "$start_lock"; echo "omac serve: OMAC_SERVE_TAILSCALE_USERS needs omac serve on 127.0.0.1 behind tailscale serve (OMAC_SERVE_HOST=127.0.0.1)" >&2; return 1 ;; esac
    export OMAC_SERVE_TAILSCALE_USERS
  fi
  export OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_SERVE_STATE OMAC_SERVE_TOKEN_FILE OMAC_SERVE_NAME OMAC_SERVE_CERT
  if [ -n "${OMAC_LISTEN_MODEL:-}" ]; then export OMAC_LISTEN_MODEL; fi
  OMAC_SERVE_STATE=$(state_dir)
  OMAC_SERVE_TOKEN_FILE=$(serve_token_file)
  case "$host" in 100.*) host=$(serve_tailscale_ip 2>/dev/null || echo "$host") ;; esac
  OMAC_SERVE_NAME="" OMAC_SERVE_CERT="" scheme=http address="$host"
  rm -f "$(serve_tls_file)"
  case "$host" in
    100.*) if OMAC_SERVE_NAME=$(serve_tailscale_name "$host"); then
        address="$OMAC_SERVE_NAME"
        serve_tls "$OMAC_SERVE_NAME" && { OMAC_SERVE_CERT=$(serve_cert_file); scheme=https; }
      fi ;;
  esac
  listen="$host"
  in_container && case "$host" in 100.*) listen=127.0.0.1 ;; esac
  state_private
  project_settings_migrate
  ( umask 077; serve_url "$address" "$port" "$scheme" > "$(serve_url_file)" )
  printf '%s %s %s\n' "$listen" "$port" "$scheme" > "$(serve_listen_file)"
  git -C "$OMAC_HOME" rev-parse HEAD > "$(serve_commit_file)" 2>/dev/null
  if [ -n "$background" ]; then
    # A session of its own: node takes SIGHUP again whatever nohup says, and would end with a terminal that closes at once.
    on_linux && command -v setsid >/dev/null 2>&1 && SERVE_SERVER=(setsid "${SERVE_SERVER[@]}")
    nohup "${SERVE_SERVER[@]}" "$listen" "$port" >> "$(state_file serve.log)" 2>&1 &
    echo $! > "$(serve_pidfile)"
    for _ in $(seq 60); do
      serve_running && ! (exec 3<>"/dev/tcp/$listen/$port") 2>/dev/null || break
      sleep 0.25
    done
    serve_running || { tail -n 3 "$(state_file serve.log)" >&2; serve_port_holder "$port" >&2; rm -f "$(serve_pidfile)" "$(serve_url_file)" "$(serve_listen_file)"; lock_drop "$start_lock"; return 1; }
    lock_drop "$start_lock"
    serve_announce
  else
    echo $$ > "$(serve_pidfile)"
    lock_drop "$start_lock"
    serve_announce
    exec "${SERVE_SERVER[@]}" "$listen" "$port"
  fi
}
