# shellcheck shell=bash
project_load() {
  local root="$1" f
  while IFS=$'\t' read -r f path; do
    PROJECT_PATH="$path"
  done < <(printf 'a\tb\n')
}

board_clean() {
  local path="$1"
  project_load "$path"
  rm -rf "$path"
}
