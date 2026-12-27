# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/relay/.
#
#   relay/NAME.env           HOST, PORT (what omac serve listens on or announces),
#                            PROXY (the target of the relay's "/" handler), KEY (its
#                            public HOST:PORT, default vps.ts.net:8443): a
#                            stubbed tailscale answering serve status, ip and
#                            status, then serve_relay_base, serve_relay_entry and
#                            serve_double_door (the target when HOST is not loopback)
# shellcheck disable=SC1090,SC2016,SC2034

run_relay() {
  (
    KEY="vps.ts.net:8443"
    . "$1"
    local state; state=$(mktemp -d)
    cat > "$state/tailscale" <<STUB
#!/bin/sh
case "\$1 \$2" in
  "serve status") printf '{"Web":{"%s":{"Handlers":{"/":{"Proxy":"%s"}}}}}' '$KEY' '$PROXY' ;;
  "ip -4") echo 100.64.0.8 ;;
  "status --json") echo '{"Self":{"DNSName":"vps.ts.net."}}' ;;
esac
STUB
    chmod +x "$state/tailscale"
    serve_tailscale_bin() { echo "$state/tailscale"; }
    echo "base: $(serve_relay_base "$HOST" "$PORT")"
    echo "entry: $(serve_relay_entry "$HOST" "$PORT")"
    echo "door: $(serve_double_door "$HOST" "$PORT")"
    rm -rf "$state"
  )
}
