#!/command/with-contenv bash
set -eu

home=/home/omac
checkout="$home/.local/share/omac"

if [ "${1:-}" != user ]; then
  install -d -o omac -g omac "$home"
  exec s6-setuidgid omac env HOME="$home" USER=omac bash "$0" user
fi

stamp=$(cat /opt/omac.stamp)
if [ "$(cat "$checkout/.image-stamp" 2>/dev/null)" = "$stamp" ] && [ -x "$home/.local/bin/omac" ]; then
  exit 0
fi

mkdir -p "$checkout" "$home/.local/bin" "$home/Dev"
rsync -a --delete \
  --exclude /config.sh --exclude /agents.env --exclude /projects/ --exclude /prompts.local/ \
  --exclude /supervise.local --exclude /.prebuilt --exclude /.image-stamp \
  --exclude node_modules/ --exclude /web/dist/ --exclude /web/dist.next/ --exclude /web/dist.old/ \
  --exclude '/.deps.*' \
  /opt/omac/ "$checkout/"
bash "$checkout/install.sh" --yes

if [ -f "$checkout/web/dist/index.html" ] && [ -d "$checkout/node_modules" ]; then
  printf '%s\n' "$stamp" > "$checkout/.image-stamp"
else
  echo "omac-seed: the install did not finish, it runs again at the next start" >&2
fi
