# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/phonelink/ (#2096).
#
#   phonelink/NAME.env     LISTEN (what omac serve listens on, 127.0.0.1 by default) and a fake tailscale on the PATH:
#                          BACKEND (its state, empty: it does not answer; none: it is not there), HTTPS=1 (the tailnet
#                          gives certificates), LOGIN (its account), TAKEN (the ports `tailscale serve` already holds for
#                          others), SERVE (what `tailscale serve --bg` does: ok, consent: prints its page and waits,
#                          silent: waits, denied, broken). `omac serve --phone-status`, then `--phone-address`, then the
#                          status again, the calls that change something, and the address kept in serve.url.
# shellcheck disable=SC1090,SC2016,SC2034

run_phonelink() {
  (
    LISTEN=127.0.0.1 BACKEND=Running HTTPS="" LOGIN=camille@example.com TAKEN="" SERVE=ok
    . "$1"
    local home; home=$(mktemp -d)
    HOME="$home/home" XDG_STATE_HOME="$home/state"
    export HOME XDG_STATE_HOME PHONE_DIR="$home" BACKEND HTTPS LOGIN TAKEN SERVE
    mkdir -p "$HOME" "$home/bin" "$(state_dir)"
    : > "$home/calls"
    cat > "$home/bin/tailscale" <<'TS'
#!/bin/bash
[ "$TAILSCALE_BE_CLI" = 1 ] || { echo "it would open its window" >&2; exit 1; }
relays() { for port in $TAKEN; do echo "$port http://127.0.0.1:3000"; done; cat "$PHONE_DIR/relay" 2>/dev/null; }
case "$1 $2" in
  "ip -4") [ "$BACKEND" = Running ] && echo 100.64.0.7 || exit 1 ;;
  "status --json") [ -n "$BACKEND" ] || exit 1
    jq -n --arg backend "$BACKEND" --arg https "$HTTPS" --arg login "$LOGIN" '{BackendState: $backend, Self: {UserID: 12, DNSName: "mac-de-camille.example.ts.net."}, User: {"12": {LoginName: $login}},
      CurrentTailnet: {MagicDNSEnabled: true}, CertDomains: (if $https == "1" then ["mac-de-camille.example.ts.net"] else null end)}' ;;
  "serve status") relays | jq -Rn '[inputs | split(" ")] | {TCP: (map({(.[0]): {HTTPS: true}}) | add), Web: (map({("mac-de-camille.example.ts.net:" + .[0]): {Handlers: {"/": {Proxy: .[1]}}}}) | add)}' ;;
  "serve --bg") echo "tailscale $*" >> "$PHONE_DIR/calls"
    case "$SERVE" in
      ok) port="${3#--https=}"; echo "$port $4" >> "$PHONE_DIR/relay" ;;
      consent) printf '\nServe is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=nABC\n\n'; exec tail -f /dev/null ;;
      silent) exec tail -f /dev/null ;;
      denied) echo "sending serve config: Access denied: serve config denied" >&2; echo "Use 'sudo tailscale serve'" >&2; exit 1 ;;
      broken) echo "error: something else" >&2; exit 1 ;;
    esac ;;
  *) echo "tailscale $*" >> "$PHONE_DIR/calls"; exit 1 ;;
esac
TS
    chmod +x "$home/bin/tailscale"
    ss() { :; }
    if [ "$BACKEND" = none ]; then serve_tailscale_bin() { return 1; }; else PATH="$home/bin:$PATH"; fi
    serve_running() { return 0; }
    SERVE_TS_SECONDS=1
    echo "$LISTEN 7685 http" > "$(serve_listen_file)"
    printf 'http://%s:7685/#token=%s' "$LISTEN" "$(serve_token)" > "$(serve_url_file)"
    echo "--- status"; serve_phone_status
    echo "--- address"; serve_phone_address
    echo "--- status after"; serve_phone_status | grep "^state"
    echo "--- calls"; cat "$home/calls"
    echo "--- serve.url: $(cut -d'#' -f1 "$(serve_url_file)")"
    echo "--- a paired phone gets: $(serve_pair Mobile | sed 's/token=.*/token/')"
    rm -rf "$home"
  )
}
