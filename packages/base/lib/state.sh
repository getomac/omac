# shellcheck shell=bash
# omac — omac.db as the bash sees it (#1378): it reads a domain with state_rows (sqlite3, read-only), as a TSV table
# with a header line naming its columns (read them by name: columns may be added), "-" for an empty field, and hands
# the rows it builds to the Core with state_put (put.ts); it never writes omac.db itself. The state dir and its
# files (state_file, state_dir), written atomically (state_write). Sourced by bin/omac. What each brick keeps there and
# reads: packages/code/lib/state.sh for the tasks.

state_file() { project_state "$1"; }

# Write stdin to $1 when it differs (atomic). Returns 0 when it changed.
# The state folder's journals kept to their last lines (#620), rewritten in place: a writer
# appending with >> (omac serve's log, a hook) goes on writing to the same file. HEADER keeps
# the first line. Nothing happens until the file is a tenth over.
state_log_trim() {
  local file="$1" keep="$2" header="${3:-}" lines tmp
  [ -f "$file" ] || return 0
  lines=$(wc -l < "$file")
  [ "$lines" -gt $(( keep + keep / 10 )) ] || return 0
  tmp=$(tmp_beside "$file") || return 0
  { [ -z "$header" ] || head -n 1 "$file"; tail -n "$keep" "$file"; } > "$tmp" && cat "$tmp" > "$file"
  rm -f "$tmp"
}

state_write() {
  local file="$1" tmp
  tmp=$(tmp_beside "$file") || return 1
  cat > "$tmp"
  if [ -f "$file" ] && cmp -s "$tmp" "$file"; then rm -f "$tmp"; return 1; fi
  mv "$tmp" "$file"
}

# state_put DOMAIN: stdin is the new table of DOMAIN, as state_rows prints it: backlog, reviews, loop, anomalies,
# next-<label>, agent-since, pr-needs, ci-fixes, attention-told, stack-held or agent-starting. When it differs
# from what omac.db has, OMAC Core takes it (put.ts): the rows go into omac.db with their transitions (#544, #577),
# the one copy (#1378). When it fails, nothing is written and the reason goes to stderr. Returns 0 when it changed.
# A table omac.db prints back the same is unchanged (only a domain it already took prints rows); an empty one, when
# the domain was taken before (state_has).
state_put() {
  local domain="$1" new err rc
  IFS= read -r -d '' new || true
  while [ "${new%$'\n'}" != "$new" ]; do new="${new%$'\n'}"; done
  if [ -n "$new" ]; then [ "$new" != "$(state_rows "$domain")" ] || return 1
  elif state_has "$domain" && [ -z "$(state_rows "$domain")" ]; then return 1; fi
  err=$(printf '%s\n' "$new" | core_node put.ts "$domain" "$(state_dir)" 2>&1 >/dev/null); rc=$?
  [ "$rc" -eq 0 ] && return 0
  printf 'omac: omac.db did not take %s: %s\n' "$domain" "$(printf '%s\n' "$err" | grep -m 1 -E 'Error|error' || printf '%s\n' "$err" | grep -v '^[[:space:]]*$' | tail -n 1)" >&2
  return 1
}

# state_rows DOMAIN: the rows omac.db keeps of DOMAIN (@omac/base/store.ts), as its TSV file used to hold them: a header line
# naming the columns (none for the HEADLESS domains of store.ts), then one row per line, "-" for a field the row
# lacks. Read with sqlite3, read-only: the bash never writes omac.db (state_put does, through the Core). Nothing when
# omac.db or the domain is missing.
state_rows() {
  local domain="$1" db headless=0
  case "$domain" in ''|*[!A-Za-z0-9_-]*) return 1 ;; esac
  db=$(state_file omac.db)
  [ -f "$db" ] || return 0
  case "$domain" in
    agent-since|agent-seen|pr-needs|ci-fixes|attention-told|stack-held|agent-starting|parked|asleep|checkouts|task-facts|remote-tasks|batches|next-*) headless=1 ;;
  esac
  sqlite3 -readonly -noheader -batch -cmd '.timeout 5000' "$db" "
    SELECT header FROM state_puts WHERE domain = '$domain' AND header != '' AND $headless = 0;
    SELECT (SELECT group_concat(coalesce(json_extract(r.data, '\$.' || char(34) || c.value || char(34)), '-'), char(9))
              FROM json_each('[' || char(34) || replace(p.header, char(9), char(34) || ',' || char(34)) || char(34) || ']') c)
      FROM state_rows r JOIN state_puts p ON p.domain = r.domain AND p.header != ''
      WHERE r.domain = '$domain' ORDER BY r.position, r.key;" 2>/dev/null
  return 0
}

# state_rows_stamp PREFIX: the rows of every domain whose name starts with PREFIX, `domain<TAB>key<TAB>data` in one read:
# what tells that they changed, not their TSV (state_rows).
state_rows_stamp() {
  local db
  case "$1" in ''|*[!A-Za-z0-9_-]*) return 1 ;; esac
  db=$(state_file omac.db)
  [ -f "$db" ] || return 0
  sqlite3 -readonly -noheader -batch -cmd '.timeout 5000' "$db" "
    SELECT domain || char(9) || key || char(9) || data FROM state_rows WHERE substr(domain, 1, length('$1')) = '$1'
      ORDER BY domain, position, key;" 2>/dev/null
  return 0
}

# state_has DOMAIN: whether omac.db ever took rows of DOMAIN (a first pass only learns what is already there).
state_has() {
  local db
  case "$1" in ''|*[!A-Za-z0-9_-]*) return 1 ;; esac
  db=$(state_file omac.db)
  [ -f "$db" ] || return 1
  [ -n "$(sqlite3 -readonly -noheader -batch -cmd '.timeout 5000' "$db" "SELECT 1 FROM state_puts WHERE domain = '$1' AND puts > 0" 2>/dev/null)" ]
}

# The state dir: omac.db and the caches.
state_dir() { local file; file=$(state_file x); printf '%s' "${file%/x}"; }

state_slug() { printf '%s' "${1//[^A-Za-z0-9]/_}"; }

# The worker's connection to its Core, kept by `omac worker join` (packages/code/lib/worker.sh); every brick asks worker_joined.
worker_conf_file() { state_file worker.env; }

# This machine is a worker (omac worker join): its tasks report to the Core through the daemon's relay, never to a local
# omac.db (omac report, the commands journal).
worker_joined() { [ -s "$(worker_conf_file)" ]; }

proof_dir() {
  proof_dir_var "$1"
  [ -d "$PROOF_DIR" ] || mkdir -p "$PROOF_DIR"; printf '%s' "$PROOF_DIR"
}

# PROOF_DIR set to checkout $1's proof folder, neither made nor read in a subshell: for a pass over every agent (#1730).
proof_dir_var() { local name="${1#/}"; PROOF_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/omac/proof/${name//[\/:]/-}"; }

update_state_file() { state_file update.json; }
