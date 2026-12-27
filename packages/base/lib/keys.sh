# shellcheck shell=bash
# omac — OMAC's keys and the keybinding cheat sheet. Sourced by bin/omac.

# ── OMAC's own keys (keys/omac.keys) ────────────────────────────────────────

keys_file() { printf '%s' "$OMAC_HOME/keys/omac.keys"; }

# OMAC's keys: key<TAB>command<TAB>description<TAB>default key, for a window
# manager to bind.
keys_bindings() {
  local key cmd desc
  while IFS=$'\t' read -r key cmd desc; do
    case "$key" in ''|'#'*) continue ;; esac
    printf '%s\t%s\t%s\t%s\n' "$key" "$cmd" "$desc" "$key"
  done < "$(keys_file)"
}

# The OMAC keys, written in the format the cheat sheet reads.
keys_config() {
  local out cmd desc key
  out="$(project_state keys.toml)"
  {
    echo "# ─── OMAC ───"
    keys_bindings | while IFS=$'\t' read -r key cmd desc _; do
      printf "%s = 'omac %s'  # %s\n" "$key" "$cmd" "$desc"
    done
  } > "$out"
  printf '%s' "$out"
}

# ── Keybinding cheat sheet, generated from the config itself ────────────────

keys_text() {
  local config; config="$(keys_config)"
  awk '
    /^# ─── / { section = $0; sub(/^# (─)+ /, "", section); sub(/ (─)+$/, "", section); next }
    /^[a-z0-9-]+ *=.*#/ {
      line = $0
      split(line, parts, "=")
      key = parts[1]; gsub(/ /, "", key)
      desc = line; sub(/^.*# */, "", desc)
      if (section != last_section) { printf "\n  %s\n", toupper(section); last_section = section }
      printf "    %-26s %s\n", pretty(key), desc
    }
    function pretty(k,   out, n, i, a) {
      n = split(k, a, "-")
      out = ""
      for (i = 1; i <= n; i++) {
        if (a[i] == "cmd") out = out "⌘ "
        else if (a[i] == "alt") out = out "⌥ "
        else if (a[i] == "ctrl") out = out "⌃ "
        else if (a[i] == "shift") out = out "⇧ "
        else if (a[i] == "minus") out = out "-"
        else if (a[i] == "equal") out = out "="
        else if (a[i] == "slash") out = out "/"
        else if (a[i] == "backtick") out = out "`"
        else if (a[i] == "semicolon") out = out ";"
        else if (a[i] == "enter") out = out "⏎"
        else if (a[i] == "space") out = out "SPACE"
        else if (a[i] == "backspace") out = out "⌫"
        else if (a[i] == "tab") out = out "⇥"
        else if (a[i] == "left") out = out "←"
        else if (a[i] == "right") out = out "→"
        else if (a[i] == "up") out = out "↑"
        else if (a[i] == "down") out = out "↓"
        else out = out toupper(a[i])
      }
      return out
    }
  ' "$config"
}

# The keys of keys/omac.keys, ⌥ and ⇧ as on a Mac keyboard.
keys_mac_label() { printf '%s' "$1" | sed 's/alt-/⌥/; s/shift-/⇧/' | tr '[:lower:]' '[:upper:]'; }

# OMAC's keys as docs/KEYBINDINGS.md: its commands' and the board's.
keys_md() {
  local key cmd desc
  echo "# Keybindings"
  echo
  echo "Generated with \`omac keys --md\` from \`keys/omac.keys\` and \`keys/board.keys\`."
  echo
  echo "## OMAC's commands"
  echo
  echo "\`omac keys --bindings\` prints them for a window manager to bind."
  echo
  echo "| Key | Action |"
  echo "| --- | --- |"
  while IFS=$'\t' read -r key cmd desc; do
    case "$key" in ''|'#'*) continue ;; esac
    printf '| %s | %s |\n' "$(keys_mac_label "$key")" "$desc"
  done < "$(keys_file)"
  keys_md_board
}

# The board's keys in the browser cockpit (keys/board.keys): ⌘ on a Mac or
# an iPad, Ctrl elsewhere.
keys_md_board() {
  echo
  echo "## Board, in the browser cockpit"
  echo
  echo "\`omac serve\` binds these from \`keys/board.keys\`; **?** lists them in"
  echo "the page. None acts while you type in a field, but for esc (it leaves the"
  echo "field) and the ⌘ / Ctrl ones."
  echo
  echo "| Mac, iPad | Linux | Action |"
  echo "| --- | --- | --- |"
  awk -F'\t' '
    /^#/ || NF != 3 { next }
    function label(k, apple,   out, n, a, i, base) {
      if (k ~ /1-9$/) { base = "1–9"; sub(/1-9$/, "", k) } else { n = split(k, a, "-"); base = a[n]; k = substr(k, 1, length(k) - length(base)) }
      out = ""
      if (k ~ /cmd-/) out = out (apple ? "⌘" : "Ctrl+")
      if (k ~ /alt-/) out = out (apple ? "⌥" : "Alt+")
      if (k ~ /shift-/) out = out "⇧"
      if (base == "down") base = "↓"; else if (base == "up") base = "↑"
      else if (base == "left") base = "←"; else if (base == "right") base = "→"
      else if (base == "enter") base = "⏎"
      else if (out != "") base = toupper(base)
      return out base
    }
    function labels(keys, apple,   n, a, i, out) {
      n = split(keys, a, ","); out = ""
      for (i = 1; i <= n; i++) out = out (i > 1 ? " " : "") "**" label(a[i], apple) "**"
      return out
    }
    { printf "| %s | %s | %s |\n", labels($1, 1), labels($1, 0), $3 }
  ' "$OMAC_HOME/keys/board.keys"
}

cmd_keys() {
  case "${1:-}" in
    --md)    keys_md; return ;;
    --bindings) keys_bindings; return ;;
    --list)  keys_text; return ;;
  esac
  if [ -t 1 ]; then keys_text | ${PAGER:-less -R}; else keys_text; fi
}
