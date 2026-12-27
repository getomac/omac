# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/prim/.
#
#   prim/NAME.env            omac prim in a real repo with a bare origin, gh and tmux stubbed
#                            (run_prim): `p NAME ARGS` prints the exit code and the JSON line
# shellcheck disable=SC1090,SC2016,SC2034

# The exit codes each primitive's code can return (0 done, 1 failed, 2 refused, 3 busy: a
# prim_fail, prim_refuse or `return N` in its body or in a prim_* helper it calls), as
# `prim_NAME<TAB>codes`.
prim_codes() {
  awk '
    /^prim_[a-z_]*\(\)/ {
      fn = $1; sub(/\(\).*/, "", fn); body[fn] = $0
      if ($0 ~ /\}[[:space:]]*$/) fn = ""
      next
    }
    fn != "" { body[fn] = body[fn] "\n" $0; if ($0 ~ /^}/) fn = "" }
    END {
      for (f in body) {
        b = body[f]; sub(/^[^{]*\{/, "", b); c = "0"
        if (b ~ /prim_fail|return 1|PRIM_ERROR=[^;]*; return 1/) c = c "1"
        if (b ~ /prim_refuse|return 2/) c = c "2"
        if (b ~ /return 3/) c = c "3"
        codes[f] = c; inner[f] = b
      }
      for (round = 0; round < 4; round++)
        for (f in body) for (g in body) {
          if (f == g || g ~ /^prim_(done|fail|refuse)$/) continue
          if (!match(inner[f], g "([^a-z_]|$)")) continue
          n = split(codes[g], d, "")
          for (i = 1; i <= n; i++) if (index(codes[f], d[i]) == 0) codes[f] = codes[f] d[i]
        }
      for (f in codes) print f "\t" codes[f]
    }' "$OMAC_HOME/packages/code/lib/prim.sh" | sort
}

# Every primitive of PRIM_NAMES has a case in tests/fixtures/prim/ for each exit code its code
# can return (#618): the fixtures are played once more, each `p NAME` noting its code.
prims_check() {
  local seen name codes code missing="" fixture all_codes
  seen=$(mktemp)
  for fixture in "$FIXTURES"/prim/*.env; do PRIM_SEEN="$seen" run_prim "$fixture" >/dev/null 2>&1; done
  # Once, not per primitive: the awk reads all of prim.sh (#1847).
  all_codes=$(prim_codes)
  for name in $PRIM_NAMES; do
    codes=$(printf '%s\n' "$all_codes" | awk -F'\t' -v f="prim_$(printf '%s' "$name" | tr '-' '_')" '$1 == f { print $2 }')
    for code in $(printf '%s' "$codes" | sed 's/./& /g'); do
      grep -qx "$name $code" "$seen" || missing="$missing$name: no case returning $code"$'\n'
    done
  done
  rm -f "$seen"
  [ -z "$missing" ] || { printf '%s' "$missing"; return 1; }
}

# omac prim in an isolated HOME: ROOT a real repo whose origin is a bare one beside it, on
# main; gh answers from GH_MERGE (ok|fail|network), GH_PR_URL (the open PR of a branch, none without), GH_AFTER (MERGED|OPEN: the state once a merge was asked), GH_VIEW (extra JSON fields of the PR), GH_STATE and GH_CLOSE (ok|fail) and logs its calls;
# tmux and the agents are stubbed. `p NAME ARGS` prints the exit code and the JSON line.
run_prim() {
  (
    local home root remote
    home=$(mktemp -d); XDG_STATE_HOME="$home/state"; export XDG_STATE_HOME HOME="$home"
    root="$home/repo"; remote="$home/origin.git"
    git init -q --bare -b main "$remote"
    git init -q -b main "$root"
    git -C "$root" -c user.name=t -c user.email=t@t commit -q --allow-empty -m first
    git -C "$root" remote add origin "$remote"
    git -C "$root" push -q -u origin main 2>/dev/null
    git -C "$root" remote set-head origin main
    gh() { echo "gh $*" >> "$home/calls"
      case "$1 $2" in
        "pr merge") [ "${GH_MERGE:-ok}" != network ] || { echo 'error connecting to api.github.com' >&2; return 1; }
                    [ "${GH_MERGE:-ok}" = ok ] || { printf 'X Pull request #%s is not mergeable: the base branch policy prohibits the merge.\nTo have the pull request merged after all the requirements have been met, add the `--auto` flag.\n' "$3" >&2; return 1; }
                    [ "${GH_AFTER:-MERGED}" != MERGED ] || : > "$home/merged" ;;
        "pr view") case "$*" in
                     *url,state*) [ -z "${GH_PR_URL:-}" ] || echo "$GH_PR_URL" ;;
                     *headRefOid*) printf '{"state":"%s","headRefOid":"abc123","isDraft":false,"reviewDecision":"APPROVED","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","statusCheckRollup":[{"status":"COMPLETED","conclusion":"SUCCESS"}]%s}\n' "${GH_STATE:-OPEN}" "${GH_VIEW:-}" ;;
                     *) if [ -f "$home/merged" ]; then echo MERGED; else echo "${GH_STATE:-OPEN}"; fi ;;
                   esac ;;
        "pr create") echo "https://example.invalid/pull/5" ;;
        "issue view") echo "${GH_STATE:-OPEN}" ;;
        "issue close") [ "${GH_CLOSE:-ok}" = ok ] || { echo "GraphQL: Could not resolve to an issue" >&2; return 1; } ;;
      esac
    }
    tmux_has() { [ "$1" = alive ]; }
    proof_chrome() { return 1; }
    sess_prompt() { echo "sent to $1: $2" >> "$home/calls"; }
    project_worktree_drop() { [ -z "${DROP_WHY:-}" ] || { echo "$DROP_WHY"; return 1; }; rm -rf "$1"; }
    p() { local out rc; rm -f "$home/merged"; out=$(cmd_prim "$@"); rc=$?; echo "rc $rc $out"; [ -z "${PRIM_SEEN:-}" ] || echo "$1 $rc" >> "$PRIM_SEEN"; }
    calls() { cat "$home/calls" 2>/dev/null; : > "$home/calls"; }
    . "$1" 2>&1 | sed "s|$home|~|g"
    rm -rf "$home"
  )
}
