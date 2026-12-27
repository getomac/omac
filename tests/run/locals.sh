# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/locals/.
#
#   locals/NAME.sh           a lib file: the lowercase variables its functions
#                            assign without a local (locals_leaks), the check
#                            packages/*/lib/*.sh and the product's doctor.sh, update.sh, uninstall.sh pass (tests/locals.allow: exceptions)
#   (i18n)                   i18n/*.tsv: every key of en.tsv in each other
#                            catalog with the same {placeholders}, none extra,
#                            none twice, and every key the code uses (t("key"),
#                            tn("key", n), omac_text key) in en.tsv
#   (isolation)              claudeaccount/ and journal/sent again under an omac
#                            agent's Claude account (CLAUDE_CONFIG_DIR,
#                            OMAC_CLAUDE_DEFAULT_DIR) and omac watch's OMAC_ORIGIN
# shellcheck disable=SC1090,SC2016,SC2034

# A lowercase variable a function of the bash assigns (x=, read x, for x in)
# without a local: bash's dynamic scope lets it overwrite the caller's (#351,
# #380). Lines "FILE FUNCTION VARIABLE"; a function that is one subshell is
# skipped. What tests/locals.allow lists is left out by locals_check.
LOCALS_AWK='
  function flush(   name) {
    if (fn != "" && !subshell) for (name in assigned) if (!(name in declared) && name != "_") print file, fn, name
    delete assigned; delete declared; fn = ""
  }
  /^[A-Za-z_][A-Za-z0-9_]* \(\) *$/ { flush(); fn = $1; at = 0; subshell = 0; next }
  fn == "" { next }
  heredoc != "" { if ($0 == heredoc) heredoc = ""; next }
  match($0, /(^|[^<])<<-?\\?\047?[A-Za-z_][A-Za-z0-9_]*/) {
    heredoc = substr($0, RSTART, RLENGTH); sub(/^[^<]?<<-?\\?\047?/, "", heredoc)
  }
  { at++; line = $0; sub(/^[ \t]+/, "", line); gsub(/"[^"]*"/, "\"\"", line); gsub(/\047[^\047]*\047/, "\047\047", line) }
  at == 2 && line ~ /^\(/ { subshell = 1 }
  line ~ /^(local|declare|typeset|readonly) / {
    count = split(line, words, /[ ;]+/)
    for (i = 2; i <= count; i++) { name = words[i]; sub(/[=\[].*/, "", name); if (name !~ /^-/) declared[name] = 1 }
  }
  match(line, /^[a-z_][a-z0-9_]*(\[[^]]*\])?\+?=/) { name = substr(line, 1, RLENGTH); sub(/[\[+=].*/, "", name); assigned[name] = 1 }
  match(line, /^for [a-z_][a-z0-9_]* in /) { split(line, words, " "); assigned[words[2]] = 1 }
  {
    rest = line
    while (match(rest, /(^|[;|&( ]|do |then )read( -[A-Za-z]+( [^ ;-][^ ;]*)?)*( [a-z_][a-z0-9_]*)+/)) {
      found = substr(rest, RSTART, RLENGTH); rest = substr(rest, RSTART + RLENGTH)
      sub(/.*read/, "", found)
      count = split(found, words, " "); skip = 0
      for (i = 1; i <= count; i++) {
        if (skip) { skip = 0; continue }
        if (words[i] ~ /^-[a-zA-Z]*[dnNptui]$/) { skip = 1; continue }
        if (words[i] !~ /^-/) assigned[words[i]] = 1
      }
    }
  }
  END { flush() }
'

locals_leaks() {
  local file
  for file in "$@"; do
    env -i PATH="$PATH" bash -c '. "$1" >/dev/null 2>&1; declare -f' _ "$file" \
      | awk -v file="${file#"$OMAC_HOME"/}" "$LOCALS_AWK"
  done
}

locals_check() {
  local leaks
  leaks=$(locals_leaks "$OMAC_HOME"/packages/*/lib/*.sh "$OMAC_HOME"/doctor.sh "$OMAC_HOME"/update.sh "$OMAC_HOME"/uninstall.sh | sort \
    | awk 'NR == FNR { allowed[$1 " " $2]; next } !(($2 " " $3) in allowed) { print "not local: " $0 }' \
        <(sed -E 's/[[:space:]]*#.*//; /^$/d' "$OMAC_HOME/tests/locals.allow") -)
  [ -z "$leaks" ] || { printf '%s\n' "$leaks"; return 1; }
}

run_locals() { locals_leaks "$1" | sort; }
