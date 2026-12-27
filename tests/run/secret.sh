# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/secret/.
#
#   secret/NAME.env     SERVICE (up: a Secret Service answers secret-tool; none:
#                       secret-tool fails, no Secret Service on the bus; missing:
#                       no secret-tool), then secret_set, secret_get, secret_delete
#                       and doctor_secrets on Linux, in a throwaway HOME. Every
#                       external command logs its argv: no value may show there.
# shellcheck disable=SC1090,SC2016,SC2034

run_secret() {
  (
    local home bin tool real grep_bin
    home=$(mktemp -d)
    grep_bin=$(command -v grep)
    HOME="$home"; XDG_STATE_HOME="$home/.local/state"; OMAC_HOME="$home/.config/omac"
    export HOME XDG_STATE_HOME OMAC_HOME
    bin="$home/bin"; mkdir -p "$bin"
    for tool in bash cat chmod dirname find grep mkdir mktemp mv rm sed stat; do
      real=$(command -v "$tool")
      printf '#!%s\nprintf "%%s\\n" "%s $*" >> "%s/argv.log"\nexec %s "$@"\n' "$(command -v bash)" "$tool" "$home" "$real" > "$bin/$tool"
      chmod +x "$bin/$tool"
    done
    on_linux() { return 0; }
    . "$1"
    secret_tool_stub "$home" "$bin"
    PATH="$bin"
    secret_scenario "$home"
    if [ -s "$home/argv.log" ]; then echo "external commands logged: yes"; else echo "external commands logged: no"; fi
    echo "argv holding a value: $("$grep_bin" -c 'tok-' "$home/argv.log")"
    rm -rf "$home"
  )
}

# secret_tool_stub HOME BIN: secret-tool as SERVICE says; the keyring is HOME/keyring.
secret_tool_stub() {
  local stub="$2/secret-tool"
  case "${SERVICE:-up}" in
    missing) return 0 ;;
    none)
      printf '#!%s\nprintf "%%s\\n" "secret-tool $*" >> "%s/argv.log"\necho "secret-tool: The name org.freedesktop.secrets was not provided by any .service files" >&2\nexit 1\n' "$(command -v bash)" "$1" > "$stub" ;;
    up)
      cat > "$stub" <<STUB
#!$(command -v bash)
printf '%s\n' "secret-tool \$*" >> "$1/argv.log"
keyring="$1/keyring"
touch "\$keyring"
case "\$1" in
  lookup) [ "\$3" = omac ] || exit 1; value=\$(awk -F'\t' -v a="\$5" '\$1 == a { print \$2 }' "\$keyring"); [ -n "\$value" ] || exit 1; printf '%s' "\$value" ;;
  store) value=\$(cat); awk -F'\t' -v a="\$7" '\$1 != a' "\$keyring" > "\$keyring.new"; printf '%s\t%s\n' "\$7" "\$value" >> "\$keyring.new"; mv "\$keyring.new" "\$keyring" ;;
  clear) awk -F'\t' -v a="\$5" '\$1 != a' "\$keyring" > "\$keyring.new"; mv "\$keyring.new" "\$keyring" ;;
esac
STUB
      ;;
  esac
  chmod +x "$stub"
  ln -s "$(command -v awk)" "$2/awk"
  ln -s "$(command -v touch)" "$2/touch"
}

secret_show() {
  local file
  file=$(secret_file)
  if [ -f "$file" ]; then
    echo "file $(short_path "$file") mode $(stat -c '%a' "$file"):"
    sed 's/\t/ <TAB> /' "$file"
  else
    echo "no file"
  fi
  [ ! -s "$HOME/keyring" ] || { echo "keyring:"; sed 's/\t/ <TAB> /' "$HOME/keyring"; }
  find "$(dirname "$file")" -name 'secrets.*' | sed 's|.*/|leftover |'
}

secret_try() {
  local value status
  value=$("$@" 2>&1)
  status=$?
  printf '%s -> %s%s\n' "$*" "$status" "${value:+ | $value}"
}
