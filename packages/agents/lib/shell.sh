# shellcheck shell=bash
# omac — the shell of a worktree: its tmux session and its logs.

shell_sha256() { if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi; }

shell_session() { printf 'shell-%s' "$(printf '%s' "$1" | shell_sha256 | cut -c1-24)"; }

shell_stop() { tmx kill-session -t "=$(shell_session "$1")" >/dev/null 2>&1 || :; }

cmd_shell() {
  case "${1:-}" in
    logs) core_node shell.ts "$(state_dir)" "${2:-$PWD}" ;;
    *) echo 'usage: omac shell logs [PATH]'; return 2 ;;
  esac
}
