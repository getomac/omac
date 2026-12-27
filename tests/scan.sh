#!/usr/bin/env bash
# omac — no client name, machine path, Tailscale name or address, nor secret in
# the files git tracks.
#
# git grep looks for /Users/, a .ts.net name, a 100.x.y.z address and the
# client names of .git/info/scan-names (an extended regex per line, # for a
# comment: the list stays out of the repo), then gitleaks scans the same files. A
# path or an address that one of tests/scan.allow's regexes matches whole is a
# made-up one; a client name never passes.
#   tests/scan.sh
#   tests/scan.sh --names         the client names alone, untracked files included, without gitleaks (tests/precheck.ts)
#   tests/scan.sh --publish DIR   what a publication sends, a folder outside git: the names of its files too, and a missing
#                                 list of names or gitleaks refuses it (publish/publish.sh)

folder=""
if [ "${1:-}" = --publish ]; then
  folder=$(cd "${2:?--publish needs a folder}" && pwd) || exit 1
fi
cd "$(dirname "$0")/.." || exit 1
here=$PWD

addresses='/Users/|\.ts\.net|(^|[^0-9.])100\.[0-9]+\.[0-9]+\.[0-9]+'
names_file="$(cd "$(git rev-parse --git-common-dir)" && pwd)/info/scan-names"
names=$(grep -v -e '^#' -e '^[[:space:]]*$' "$names_file" 2>/dev/null | paste -sd '|' -)
if [ -z "$names" ]; then
  echo "Client names not checked: no $names_file"
  [ -z "$folder" ] || exit 1
fi

if [ "${1:-}" = --names ]; then
  [ -n "$names" ] || exit 0
  found=$(git grep --untracked -n -I -i -o -E "$names")
  case $? in
    0) printf '%s\n' "$found" | sort -u; echo "Above: a real client, person or machine name (.git/info/scan-names). Put a made-up one instead."; exit 1 ;;
    1) exit 0 ;;
    *) exit 2 ;;
  esac
fi

tree=$(mktemp -d)
trap 'rm -rf "$tree"' EXIT
mkdir "$tree/files" "$tree/list"
if [ -n "$folder" ]; then
  scanned=$folder
  (cd "$folder" && find . \( -type f -o -type l \) | sed 's|^\./||' | sort) > "$tree/list/file-names"
else
  scanned="$tree/files"
  git ls-files -z | tar --null -T - -cf - | tar -xf - -C "$scanned"
  git ls-files > "$tree/list/file-names"
fi

status=0
# scan_for REGEX OPTION [PATHSPEC…]: what git grep, with OPTION, finds of it in the files and in their names. A regex git
# cannot read fails the scan: it would find nothing.
scan_for() {
  local regex="$1" option="$2" code dir; shift 2
  for dir in "$scanned" "$tree/list"; do
    (cd "$dir" && git grep --no-index -n -I -i "$option" -E "$regex" -- . "$@")
    code=$?
    [ "$code" -le 1 ] || { echo "git grep failed ($code): a regex of $names_file?" >&2; return 2; }
  done
}

# Each path and address of the lines found, alone, less the made-up ones: one does not hide another on its line.
found=$(scan_for "$addresses" --no-color ':!tests/scan.sh' ':!tests/scan.allow') || status=1
found=$(printf '%s\n' "$found" | perl -e '
  open(my $allow, "<", shift) or die "scan.allow: $!";
  my @allowed = map { chomp; $_ } <$allow>;
  while (<STDIN>) {
    my ($place, $line) = /^(.*?:\d+:)(.*)$/ or next;
    while ($line =~ m{(/Users/[^/\s"\x27`),;:?<]*/?|(?<![\w<>*.-])[\w<>*.-]+\.ts\.net|(?<![\d.])100\.\d+\.\d+\.\d+)}gi) {
      my $match = $1;
      print "$place$match\n" unless grep { $match =~ /^(?:$_)$/i } @allowed;
    }
  }' "$here/tests/scan.allow") || status=1
if [ -n "$found" ]; then
  printf '%s\n' "$found"
  echo "Above: a machine path or a Tailscale name or address. Neutralise it, or add its made-up form to tests/scan.allow."
  status=1
fi
if [ -n "$names" ]; then
  found=$(scan_for "$names" -o) || status=1
  if [ -n "$found" ]; then
    printf '%s\n' "$found"
    echo "Above: a real client, person or machine name (.git/info/scan-names). Put a made-up one instead."
    status=1
  fi
fi

command -v gitleaks >/dev/null || { echo "gitleaks is not installed: brew install gitleaks"; exit 1; }
gitleaks dir "$scanned" --no-banner --redact || status=1
exit "$status"
