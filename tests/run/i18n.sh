# shellcheck shell=bash
# omac — tests/run.sh: the i18n check, run once on the whole checkout.
# shellcheck disable=SC1090,SC2016,SC2034

catalog_keys() { awk -F '\t' '!/^#/ && index($0, "\t") { print $1 }' "$1"; }

catalog_placeholders() {
  awk -F '\t' '!/^#/ && index($0, "\t") {
    line = $0; split("", seen); count = 0
    while (match(line, /\{[A-Za-z0-9_]+\}/)) {
      mark = substr(line, RSTART, RLENGTH); line = substr(line, RSTART + RLENGTH)
      if (!(mark in seen)) { seen[mark] = 1; marks[++count] = mark }
    }
    for (i = 2; i <= count; i++) { mark = marks[i]; j = i - 1; while (j > 0 && marks[j] > mark) { marks[j + 1] = marks[j]; j-- } marks[j + 1] = mark }
    found = count ? "" : " "
    for (i = 1; i <= count; i++) found = found marks[i] " "
    print $1 "\t" found
  }' "$1" | sort
}

# The keys the code asks for: one per line, a key the check cannot read
# (t(name), t("Some text")) as "?" and what was written. Comments are left
# out, and a line that ends with "// i18n: dynamic" (the catalog's own code).
code_keys() {
  local root="$OMAC_HOME" call
  {
    find "$root/web/src" "$root"/packages/*/web/src -type f \( -name '*.ts' -o -name '*.tsx' \) ! -name i18n.ts 2>/dev/null | sort | xargs cat 2>/dev/null \
      | grep -vE '^[[:space:]]*//' | sed -E "s/(^|[^A-Za-z0-9_.\$])(tn?)\\('([^']*)'/\\1\\2(\"\\3\"/g" | grep -oE '(^|[^A-Za-z0-9_.$])tn?\([^),]*' | sed -E 's/^[^t]*//'
    cat "$root"/packages/*/lib/*.sh "$root"/doctor.sh "$root"/update.sh "$root"/uninstall.sh "$root/install.sh" "$root/bin/omac" | grep -vE '^[[:space:]]*#' | grep -oE '(^|[^A-Za-z0-9_])omac_text [^ )"]+' | sed -E 's/^[^o]*omac_text /t("/; s/$/"/'
  } | while IFS= read -r call; do
    case "$call" in
      tn\(\"*\") call=${call#tn(\"}; call=${call%\"}; printf '%s.one\n%s.other\n' "$call" "$call" ;;
      t\(\"*\") call=${call#t(\"}; call=${call%\"}; printf '%s\n' "$call" ;;
      *) printf '?\t%s\n' "$call" ;;
    esac
  done | sort -u
}

# The keys of en.tsv nothing reads (#623): not in a literal t("…") of the front, nor
# an omac_text, nor written whole in the Core or the bash, nor under a prefix the Core reads by name
# ('settings.refused.' + kind).
i18n_unread() {
  local key prefix
  comm -23 <(catalog_keys "$OMAC_HOME/i18n/en.tsv" | sort -u) <(code_keys | grep -v '^?' | sort -u) | while IFS= read -r key; do
    prefix="${key%.*}"
    grep -rqF -e "$key" "$OMAC_HOME"/packages/*/core/*.ts "$OMAC_HOME"/packages/*/lib/*.sh "$OMAC_HOME"/packages/*/lib/*.ts "$OMAC_HOME"/doctor.sh "$OMAC_HOME"/update.sh "$OMAC_HOME"/uninstall.sh 2>/dev/null && continue
    grep -rqF -e "'$prefix." -e "\"$prefix." -e "$prefix\\." "$OMAC_HOME"/packages/*/core/*.ts 2>/dev/null && continue
    printf '%s\n' "$key"
  done
}

# A key nothing reads is only told (a warn line), any other gap fails the check.
i18n_check() {
  local en="$OMAC_HOME/i18n/en.tsv" catalog name problems=""
  [ -f "$en" ] || { echo "no i18n/en.tsv"; return 1; }
  for catalog in "$OMAC_HOME"/i18n/*.tsv; do
    name=$(basename "$catalog")
    problems="$problems$(catalog_keys "$catalog" | sort | uniq -d | sed "s/^/$name: twice: /")"$'\n'
    problems="$problems$(catalog_keys "$catalog" | grep -vE '^[a-z0-9_]+(\.[a-z0-9_-]+)+$' | sed "s/^/$name: not a key: /")"$'\n'
    [ "$catalog" = "$en" ] && continue
    problems="$problems$(comm -23 <(catalog_keys "$en" | sort -u) <(catalog_keys "$catalog" | sort -u) | sed "s/^/$name: missing: /")"$'\n'
    problems="$problems$(comm -13 <(catalog_keys "$en" | sort -u) <(catalog_keys "$catalog" | sort -u) | sed "s/^/$name: not in en.tsv: /")"$'\n'
    problems="$problems$(join -t "$(printf '\t')" <(catalog_placeholders "$en") <(catalog_placeholders "$catalog") \
      | awk -F '\t' -v name="$name" '$2 != $3 { print name ": placeholders of " $1 ": " $3 "instead of " $2 }')"$'\n'
  done
  i18n_unread | sed 's/^/warn i18n: en.tsv: never read: /'
  problems="$problems$(code_keys | grep '^?' | sed 's/^?\t/code: not a literal key: /')"$'\n'
  problems="$problems$(comm -23 <(code_keys | grep -v '^?') <(catalog_keys "$en" | sort -u) | sed 's/^/code: not in en.tsv: /')"$'\n'
  problems=$(printf '%s' "$problems" | grep -v '^$')
  [ -z "$problems" ] || { printf '%s\n' "$problems"; return 1; }
}
