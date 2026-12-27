# shellcheck shell=bash
# omac — the anomalies omac keeps in omac.db (the domain anomalies, state_rows anomalies): raised, cleared and
# settled by each brick's rules (packages/code/lib/anomaly.sh for the code's), and the masking of secrets (redact) everything that
# leaves omac goes through. Sourced by bin/omac.

REDACT_SECRET_WORD='([Aa][Pp][Ii][_-]?[Kk][Ee][Yy]|[Kk][Ee][Yy]|[Tt][Oo][Kk][Ee][Nn]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Pp][Aa][Ss][Ss]([Ww][Oo]?[Rr][Dd])?)'

# redact_secrets: tokens, keys and passwords on stdin masked, the rest kept.
redact_secrets() {
  sed -E \
    -e 's#github_pat_[A-Za-z0-9_]+#<token>#g' \
    -e 's#(^|[^A-Za-z0-9_-])sk-(ant-)?[A-Za-z0-9_-]{16,}#\1<token>#g' \
    -e 's#(A3T[A-Z0-9]|AKIA|ASIA)[A-Z0-9]{16}#<token>#g' \
    -e 's#gh[pousr]_[A-Za-z0-9]+#<token>#g' \
    -e 's#("[^"]*'"$REDACT_SECRET_WORD"'[^"]*"[[:space:]]*:[[:space:]]*)"[^"]*"#\1"<secret>"#g' \
    -e 's#(--?[A-Za-z-]*'"$REDACT_SECRET_WORD"')([[:space:]]+|=)[^-[:space:]"\\][^[:space:]"\\]*#\1\4<secret>#g' \
    -e 's#(^|[^A-Za-z0-9_])([A-Za-z0-9_.-]*'"$REDACT_SECRET_WORD"')=[^[:space:]"\\,&]+#\1\2=<secret>#g' \
    -e 's#Bearer( +)(undefined|null)([^[:alnum:]_.-]|$)#Bearer\1<\2>\3#g' \
    -e 's#Bearer +[^<[:space:]"\\,][^[:space:]"\\,]*#Bearer <secret>#g' \
    -e 's#Bearer( +)<(undefined|null)>#Bearer\1\2#g'
}

# redact: what leaves the machine (a journal, a command's output, a QA note), secrets, homes and the tailnet masked.
redact() {
  local text; text=$(cat)
  [ -z "${HOME:-}" ] || text=${text//"$HOME"/"~"}
  printf '%s' "$text" | redact_secrets | sed -E \
    -e 's#/(Users|home)/[^/[:space:]"\\]+#<home>#g' \
    -e 's#[A-Za-z0-9.-]+\.ts\.net#<tailnet>#g' \
    -e 's#(^|[^0-9.])100\.[0-9]+\.[0-9]+\.[0-9]+#\1<tailnet-ip>#g' \
    -e 's#(^|[^A-Za-z0-9_])([A-Z][A-Z0-9_]*)=[^[:space:]"\\,]+#\1\2=<secret>#g'
}

anomaly_now() { date +%s; }

anomaly_raise() {
  local kind="$1" key="$2" project="$3" evidence="$4" each_sighting="${5:-}" now
  now=$(anomaly_now)
  evidence=$(printf '%s' "$evidence" | tr '\t\n\r' '   ')
  ANOMALY_KIND="$kind" ANOMALY_KEY="$key" ANOMALY_PROJECT="${project:--}" ANOMALY_EVIDENCE="${evidence:--}" ANOMALY_NOW="$now" ANOMALY_EACH="$each_sighting" \
    awk -F'\t' -v OFS='\t' '
      BEGIN { print "kind", "key", "project", "first", "last", "count", "evidence", "status" }
      $1 == "kind" { next }
      $1 == ENVIRON["ANOMALY_KIND"] && $2 == ENVIRON["ANOMALY_KEY"] {
        $3 = ENVIRON["ANOMALY_PROJECT"]; $5 = ENVIRON["ANOMALY_NOW"]; $7 = ENVIRON["ANOMALY_EVIDENCE"]
        if ($8 == "cleared") { $8 = "open"; $6++ }
        else if (ENVIRON["ANOMALY_EACH"] == "each") $6++
        found = 1
      }
      { print }
      END { if (!found) print ENVIRON["ANOMALY_KIND"], ENVIRON["ANOMALY_KEY"], ENVIRON["ANOMALY_PROJECT"], ENVIRON["ANOMALY_NOW"], ENVIRON["ANOMALY_NOW"], 1, ENVIRON["ANOMALY_EVIDENCE"], "open" }
    ' < <(state_rows anomalies) | state_put anomalies
  return 0
}

anomaly_clear() {
  state_has anomalies || return 0
  ANOMALY_KIND="$1" ANOMALY_KEY="$2" \
    awk -F'\t' -v OFS='\t' '$1 == ENVIRON["ANOMALY_KIND"] && $2 == ENVIRON["ANOMALY_KEY"] && ($8 == "open" || $8 == "relayed") { $8 = "cleared" } { print }' <(state_rows anomalies) \
    | state_put anomalies
  return 0
}

anomaly_open_keys() {
  awk -F'\t' -v kind="$1" '$1 == kind && ($8 == "open" || $8 == "relayed") { print $2 }' <(state_rows anomalies) 2>/dev/null
}

# The rule of KIND found violated on stdin, `key<TAB>project<TAB>evidence` per line: those are
# raised, and the open ones of that kind missing from it are cleared.
anomaly_settle() {
  local kind="$1" key project evidence raised=""
  while IFS=$'\t' read -r key project evidence; do
    [ -n "$key" ] || continue
    anomaly_raise "$kind" "$key" "$project" "$evidence"
    raised+="$key"$'\n'
  done
  while IFS= read -r key; do
    grep -qxF -- "$key" <<< "$raised" || anomaly_clear "$kind" "$key"
  done < <(anomaly_open_keys "$kind")
}
