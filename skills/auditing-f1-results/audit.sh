#!/usr/bin/env bash
# Read-only audit of one season on the live app. Usage: bash audit.sh 2026
# AUDIT_KEEP=<dir> keeps the downloaded data there instead of deleting it.
set -euo pipefail

season="${1:-}"
[[ "$season" =~ ^[0-9]{4}$ ]] || { echo "usage: bash audit.sh <season>, for example 2026" >&2; exit 2; }

here="$(cd "$(dirname "$0")" && pwd)"
data="${AUDIT_KEEP:-$(mktemp -d)}"
mkdir -p "$data"
rm -f "$data"/results-*.json "$data"/sprint-*.json
[[ -n "${AUDIT_KEEP:-}" ]] || trap 'rm -rf "$data"' EXIT

if ! ssh -p "${AUDIT_PORT:-314}" "${AUDIT_HOST:-pedropatata@192.168.1.118}" \
  "docker exec -i f1-postgres psql -U f1user -d f1_predictions -q -At -v ON_ERROR_STOP=1 -v season=$season" \
  < "$here/export.sql" > "$data/db.json" 2> "$data/ssh.err"; then
  cat "$data/ssh.err" >&2
  echo "Could not read the database. Nothing was checked." >&2
  exit 2
fi

# Jolpi gives at most 100 rows a page: a season has several pages
for kind in results sprint; do
  offset=0
  while :; do
    page="$data/$kind-$offset.json"
    curl -fsS -m 30 -A "results-audit/1.0" \
      "https://api.jolpi.ca/ergast/f1/$season/$kind/?format=json&limit=100&offset=$offset" -o "$page" ||
      { echo "Jolpi did not answer. Nothing was checked." >&2; exit 2; }
    total=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["MRData"]["total"])' "$page")
    offset=$((offset + 100))
    [[ $offset -ge $total ]] && break
    sleep 0.3
  done
done

# F1DB, a second opinion (https://github.com/f1db/f1db, CC BY 4.0): about 4.5 MB per run.
# releases/latest leaves out pre-releases. Without F1DB the Jolpi check still runs and says so.
rm -f "$data/f1db-csv.tgz" "$data/f1db.tag"
if release=$(curl -fsS -m 30 -A "results-audit/1.0" https://api.github.com/repos/f1db/f1db/releases/latest |
  python3 -I -c '
import json, sys
release = json.load(sys.stdin)
asset = next(a for a in release["assets"] if a["name"] == "f1db-csv.tgz")
url = asset["browser_download_url"]
assert url.startswith("https://github.com/f1db/f1db/releases/download/"), url
print(release["tag_name"], url, asset["digest"].removeprefix("sha256:"))'); then
  read -r tag url sha <<<"$release"
  if curl -fsSL -m 120 -A "results-audit/1.0" -o "$data/f1db-csv.tgz" "$url" &&
    [[ "$(shasum -a 256 "$data/f1db-csv.tgz" | cut -d' ' -f1)" == "$sha" ]]; then
    echo "$tag" > "$data/f1db.tag"
  else
    rm -f "$data/f1db-csv.tgz"
    echo "F1DB download failed or its checksum is wrong. Continuing without it." >&2
  fi
else
  echo "F1DB could not be reached. Continuing without it." >&2
fi

python3 -I "$here/audit.py" "$data"
