# shellcheck shell=bash
# omac — tests/run.sh: the prompts check, run once on the whole checkout.
# shellcheck disable=SC1090,SC2016,SC2034

# omac prompts: each prompt of the registry has its default in the repo and
# every {placeholder} of it listed; an override beats the default and a legacy
# OMAC_*_PROMPT, a blank or reset one gives the default back, and a machine's
# overrides are ignored by git.
prompts_check() {
  local home id file placeholders legacy warn token problems="" text marker="edited prompt {number}"
  home=$(mktemp -d); mkdir -p "$home/real"
  ln -s "$OMAC_HOME/prompts" "$home/prompts"; ln -s "$OMAC_HOME/modes" "$home/modes"; ln -s "$OMAC_HOME/packages" "$home/packages"
  problems=$(
    OMAC_HOME="$home"; : > "$home/config.sh"
    while IFS='|' read -r id file placeholders legacy warn; do
      [ -s "$home/$file" ] || { echo "$id: no default $file"; continue; }
      for token in $placeholders; do
        grep -qF -- "$token" "$home/$file" || echo "$id: $token is not in $file"
      done
      for token in $(grep -o '{{[a-z_]*}}\|{[a-z_]*}' "$home/$file" | sort -u); do
        printf ' %s ' "$placeholders" | grep -qF -- " $token " || echo "$id: $token is in $file but not listed"
      done
      prompt_write "$id" <<< "$marker"
      [ "$(prompt_text "$id")" = "$marker" ] || echo "$id: the override is not used"
      [ -z "$legacy" ] || { text=$(export "$legacy=legacy"; prompt_text "$id"); [ "$text" = "$marker" ] || echo "$id: $legacy beats the override"; }
      prompt_reset "$id"
      [ "$(prompt_text "$id")" = "$(prompt_default "$id")" ] || echo "$id: reset does not give the default back"
      printf '  \n' | prompt_write "$id"
      [ "$(prompt_text "$id")" = "$(prompt_default "$id")" ] || echo "$id: a blank override is not the default"
      [ -e "$(prompt_override_file "$id")" ] && echo "$id: a blank write left a file"
      [ -z "$legacy" ] || { text=$(export "$legacy=legacy"; prompt_text "$id"); [ "$text" = legacy ] || echo "$id: $legacy is not used"; }
    done < <(prompts_registry)
    [ "$(prompt_render issue number=7 'title=A & B' repo=r branch=b 'issue=x {number}')" = "$(prompt_default issue | sed -e 's/{number}/7/g' -e 's/{title}/A \& B/' -e 's/{repo}/r/' -e 's/{branch}/b/' -e 's/{issue}/x {number}/')" ] || echo "prompt_render: placeholders filled wrongly"
  )
  rm -rf "$home"
  local registered; registered=$(prompts_registry | cut -d'|' -f2)
  for file in "$OMAC_HOME"/prompts/*.md "$OMAC_HOME"/packages/*/prompts/*.md; do
    grep -qxF "${file#"$OMAC_HOME"/}" <<< "$registered" || problems="${problems:+$problems
}${file#"$OMAC_HOME"/} is not in the registry (prompts_registry)"
  done
  git -C "$OMAC_HOME" check-ignore -q prompts.local/issue.md || problems="${problems:+$problems
}prompts.local/ is not ignored by git"
  [ -z "$problems" ] || { printf '%s\n' "$problems"; return 1; }
}
