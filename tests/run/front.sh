# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/front/.
#
#   front/NAME.env           SERVED (the ports tailscale serve has), PORT (the
#                            front's), HOST_STATUS (its answer to the MagicDNS
#                            name): the dev command with OMAC_FRONT_HOST=tailscale,
#                            then what check_front_tailnet says, hop by hop (front_hops):
#                            DEV_UP=0 (nothing on the port), RELAY_HEALTH (the relay's
#                            /__omac/health, empty: no relay), REAL (tailscale serve
#                            status: `tailnet target scheme`), TAILNET_CODE (the end to
#                            end answer, 200 by default), ERROR (front_error); with TASK_PORTS (the
#                            tasks.tsv ports), front_sync's tailscale calls instead;
#                            FRONT_URL_PORT (with SERVED, and FRONT_HOST=off to unset OMAC_FRONT_HOST): front_url,
#                            the address the agent's prompt, omac check and the captures share with the cockpit;
#                            REAL (SERVED's form): what tailscale serve status really says, SERVED when unset;
#                            TS_FAIL: tailscale refuses (no operator), the sudo helper is used;
#                            HTTPS=1: the tailnet has certificates, HTTPS_FAIL: tailscale refuses --https;
#                            HTTPS_CACHE (the remembered answer, written now) and HELPER_AT (the helper's
#                            touch -t date): what front_https says on a tailnet with certificates
# shellcheck disable=SC1090,SC2016,SC2034

run_front() {
  (
    . "$1"
    if [ -n "${HTTPS_CACHE:-}" ]; then
      local state; state=$(mktemp -d)
      state_file() { echo "$state/$1"; }
      serve_tailscale_bin() { echo "$state/tailscale"; }
      front_serve_helper() { echo "$state/helper"; }
      printf '#!/bin/sh\necho "{\\"CertDomains\\":[\\"m.ts.net\\"]}"\n' > "$state/tailscale"; chmod +x "$state/tailscale"
      : > "$state/helper"; touch -t "$HELPER_AT" "$state/helper"
      echo "$HTTPS_CACHE" > "$state/front.https"
      if front_https; then echo "https: yes"; else echo "https: no"; fi
      rm -rf "$state"
      return
    fi
    OMAC_FRONT_HOST=tailscale PROJECT_DEV="npm start" PROJECT_WORKTREE="" PROJECT_PATH=$(mktemp -d)
    PROJECT_ROOT="$PROJECT_PATH"
    front_name() { echo '<machine>.ts.net'; }
    front_served() { printf '%b\n' "$SERVED" | awk 'NF { print $1, $2, ($3 == "" ? "http" : $3) }'; }
    front_https() { [ "${HTTPS:-0}" = 1 ]; }
    check_http() { printf '%s' "$HOST_STATUS"; }
    if [ -n "${FRONT_URL_PORT:-}" ]; then
      [ "${FRONT_HOST:-}" != off ] || OMAC_FRONT_HOST=""
      echo "url: $(front_url "$FRONT_URL_PORT")"
      CHECK_FRONT_URL="" CHECK_URLS=""
      check_front_urls "$FRONT_URL_PORT"
      echo "first: $CHECK_FRONT_URL"
      printf 'test on:\n%s' "$CHECK_URLS"
      rm -rf "$PROJECT_PATH"
      return
    fi
    if [ -n "${TASK_PORTS:-}" ]; then
      local state; state=$(mktemp -d)
      state_file() { echo "$state/$1"; }
      front_serve_port() { echo 7685; }
      serve_tailscale_bin() { echo "$state/tailscale"; }
      front_served() { awk 'NF { print $1, $2, ($3 == "" ? "http" : $3) }' "$(front_served_file)"; }
      printf '%b\n' "${REAL-$SERVED}" | awk 'NF { t = ($4 == "" ? $1 : $4); web = web sep "\"m.ts.net:" $2 "\":{\"Handlers\":{\"/\":{\"Proxy\":\"http://localhost:" t "\"}}}"; tcp = tcp sep "\"" $2 "\":{\"" ($3 == "https" ? "HTTPS" : "HTTP") "\":true}"; sep = "," }
        END { printf "{\"TCP\":{%s},\"Web\":{%s}}\n", tcp, web }' > "$state/status.json"
      printf '#!/bin/sh\ncase "$1 $2" in "serve status") cat "%s/status.json"; exit 0 ;; esac\necho "$*" >> "%s/calls"\n%s\n%s\n' "$state" "$state" "${HTTPS_FAIL:+case \"\$*\" in *--https=*) exit 1 ;; esac}" "${TS_FAIL:+exit 1}" > "$state/tailscale"; chmod +x "$state/tailscale"
      if [ -n "${TS_FAIL:-}" ]; then
        printf '#!/bin/sh\nn=$1; shift 2; echo "sudo $n helper $*" >> "%s/calls"\n' "$state" > "$state/sudo"; chmod +x "$state/sudo"
        printf '#!/bin/sh\n' > "$state/helper"; chmod +x "$state/helper"
        front_serve_helper() { echo "$state/helper"; }
        PATH="$state:$PATH"
      fi
      fixture_files_as_state
      { printf 'path\tport\n'; for port in $TASK_PORTS; do printf 'x\t%s\n' "$port"; done; } > "$state/tasks.tsv"
      printf '%b\n' "$SERVED" > "$(front_served_file)"
      front_sync
      echo "calls:"; cat "$state/calls" 2>/dev/null
      echo "served:"; cat "$(front_served_file)"
      rm -rf "$state" "$PROJECT_PATH"
      return
    fi
    local healthy='{"relay":"omac-relay","port":3001,"front":"up"}'
    docker_port_listening() { [ "${DEV_UP:-1}" = 1 ]; }
    front_relay_health() { printf '%s' "${RELAY_HEALTH-$healthy}"; }
    serve_tailscale_bin() { echo tailscale; }
    front_tailscale_served() { printf '%b\n' "${REAL-}"; }
    front_tailnet_code() { printf '%s' "${TAILNET_CODE:-200}"; }
    front_error() { printf '%s' "${ERROR:-}"; }
    echo "dev: $(project_dev_cmd local)"
    CHECK_OUT="" CHECK_FAIL=""
    check_front_tailnet "$PORT"
    printf '%s' "$CHECK_OUT"
    echo "down:$CHECK_FAIL"
    rm -rf "$PROJECT_PATH"
  )
}
