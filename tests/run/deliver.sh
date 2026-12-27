# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/deliver/.
#
#   deliver/NAME.env         what omac does when an agent stops with work left: prepare (guards, commit), ship, record (run_deliver)
# shellcheck disable=SC1090,SC2016,SC2034

# A stop delivering the task's work as the Core's deliver verb does (packages/code/core/flows.ts: proof_deliver_prepare, ship, proof_deliver_record):
# a real repository whose origin looks like GitHub, gh and ship stubbed (SHIP_FAIL: what ship says before failing). `stop`
# prints what the preparation decided, then the card's report; ASKED is the epoch of the agent's last message (0: any report counts).
run_deliver() {
  (
    local home root wt
    home=$(project_realpath "$(mktemp -d)"); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    root="$home/repo"; wt="$home/7-feature"
    git init -q -b main "$root"
    git -C "$root" -c user.name=t -c user.email=t@t -c commit.gpgsign=false commit -q --allow-empty -m first
    git -C "$root" remote add origin https://github.com/o/r
    git -C "$root" update-ref refs/remotes/origin/main HEAD
    git -C "$root" worktree add -q -b 7-feature "$wt" 2>/dev/null
    git -C "$root" config user.name t; git -C "$root" config user.email t@t; git -C "$root" config commit.gpgsign false
    gh() { :; }
    state_tasks() { :; }
    ship() {
      echo "ship $(basename "$1") stay=${OMAC_STAY:-}" >> "$home/calls"
      if [ -n "${SHIP_FAIL:-}" ]; then notify OMAC "$SHIP_FAIL"; return 1; fi
      notify OMAC "PR opened: Feature"
    }
    report() { local rc; (cd "${AT:-$wt}" && cmd_report "$@"); rc=$?; echo "rc $rc"; }
    unreport() { rm -f "$XDG_STATE_HOME"/omac/proof/*/report.json "$XDG_STATE_HOME"/omac/proof/*/delivery.json; }
    card() { jq -r '"card: \(.status) by=\(.by // "agent") undelivered=\(.undelivered // "-") \(.question // .summary // "")"' "$XDG_STATE_HOME"/omac/proof/*/report.json 2>/dev/null || echo "card: no report"; }
    stop() {
      local at="${AT:-$wt}" prepared outcome out
      prepared=$(proof_deliver_prepare "$at" "${ASKED:-0}")
      outcome=$(jq -r '.outcome' <<< "$prepared")
      jq -c '{outcome, kind, reason, message, question}' <<< "$prepared" | sed 's/,"[a-z]*":null//g'
      case "$outcome" in
        ready)
          if ship "$at"; then proof_deliver_record "$at" "$(jq -c '{delivered: true, needsReview: false, reported, status, summary, last, loop}' <<< "$prepared")"
          else proof_deliver_record "$at" "$(jq -nc --arg reason "$SHIP_FAIL" --argjson loop "$(jq .loop <<< "$prepared")" '{delivered: false, kind: "push", reason: $reason, loop: $loop}')"
          fi ;;
        refused) out=$(proof_deliver_record "$at" "$(jq -c '{delivered: false, kind, reason, next, loop}' <<< "$prepared")"); [ -z "$out" ] || echo "told: $out" ;;
        blocked) proof_deliver_record "$at" "$(jq -c '{blocked: true, question, options, loop}' <<< "$prepared")" ;;
      esac
      card
    }
    calls() { cat "$home/calls" 2>/dev/null; : > "$home/calls"; }
    commits() { git -C "$wt" log --format='%s' origin/main..HEAD; }
    . "$1" 2>&1 | sed "s|$home|~|g"
    rm -rf "$home"
  )
}
