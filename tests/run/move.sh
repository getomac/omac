# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/move/.
#
#   move/NAME.env            CONFIG, STATE, NEW_STATE (the folders before),
#                            LOGIN (launchd|systemd), STEP (link-back): a
#                            throwaway HOME after folders_move_once, twice
# shellcheck disable=SC1090,SC2016,SC2034

run_move() {
  (
    CONFIG="" STATE="" NEW_STATE="" LOGIN="" STEP=""
    . "$1"
    local home old_config old_state new_state entry target
    home=$(mktemp -d); HOME="$home" OMAC_PLATFORM=Darwin
    unset XDG_STATE_HOME XDG_CONFIG_HOME
    old_config="$home/.config/omarchy-mac" old_state="$home/.local/state/omarchy-mac" new_state="$home/.local/state/omac"
    mkdir -p "$home/clone/packages" "$home/.config" "$home/.local/state"
    case "$CONFIG" in
      link) ln -s "$home/clone" "$old_config" ;;
      dir) mv "$home/clone" "$old_config" ;;
    esac
    case "$STATE" in
      dir)
        mkdir "$old_state"; echo old-token > "$old_state/serve.token"; echo subscription > "$old_state/webpush.tsv"
        printf '"%s/bin/omac" agent-hook done\n' "$old_config" > "$old_state/claude-hooks.json" ;;
      recreated) mkdir "$old_state"; echo stale-token > "$old_state/serve.token"; echo beat > "$old_state/watch.beat" ;;
    esac
    case "$NEW_STATE" in
      empty) mkdir "$new_state" ;;
      full) mkdir "$new_state"; echo new-token > "$new_state/serve.token" ;;
    esac
    case "$LOGIN" in
      launchd)
        mkdir -p "$home/Library/LaunchAgents"
        printf '<key>Label</key><string>dev.omarchy-mac.startup</string>\n<array><string>%s/bin/omac</string><string>startup</string></array>\n<key>OMAC_HOME</key><string>%s</string>\n' \
          "$old_config" "$old_config" > "$home/Library/LaunchAgents/dev.omarchy-mac.startup.plist" ;;
      systemd)
        mkdir -p "$home/.config/systemd/user"
        printf 'Environment=OMAC_HOME=%s\nExecStart=%s/bin/omac watch\n' "$old_config" "$old_config" > "$home/.config/systemd/user/omac-watch.service" ;;
    esac
    OMAC_HOME="$old_config"
    if [ "$STEP" = link-back ]; then
      folders_link_back "$old_state" "$new_state" && echo "linked back"
    else
      folders_move_once; folders_move_once
      echo "OMAC_HOME: ~${OMAC_HOME#"$home"}"
    fi
    find "$home" -mindepth 1 | sort | while IFS= read -r entry; do
      if [ -L "$entry" ]; then
        target=$(readlink "$entry"); case "$target" in "$home"*) target="~${target#"$home"}" ;; esac
        echo "~${entry#"$home"} -> $target"
      elif [ -d "$entry" ]; then echo "~${entry#"$home"}/"
      else echo "~${entry#"$home"}:"; sed "s|$home|~|g; s/^/  /" "$entry"
      fi
    done
    folders_unmoved | sed "s|$home|~|g; s/^/unmoved: /"
    rm -rf "$home"
  )
}
