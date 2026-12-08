#!/usr/bin/env bash
# Nightly copy of the live database, on the Pi.
#   backup-db.sh          write one copy, then drop the oldest beyond BACKUP_KEEP
#   backup-db.sh status   say how old the newest copy is (changes nothing)
# The copies hold email addresses and password hashes: they stay in a folder only the
# owner's user can read, and never go into the repository.
set -euo pipefail
umask 077

DIR="${BACKUP_DIR:-$HOME/db-backups}"
KEEP="${BACKUP_KEEP:-30}"

# Only the files this job wrote. Copies made by hand have other names and stay.
copies() { ls -1 "$DIR"/nightly-*.sql.gz 2>/dev/null || true; }

case "${1:-run}" in
  run)
    mkdir -p "$DIR"
    chmod 700 "$DIR"
    out="$DIR/nightly-$(date +%F-%H%M%S).sql.gz"
    part="$out.part"
    trap 'rm -f "$part"' EXIT
    docker exec f1-postgres pg_dump -U f1user f1_predictions | gzip > "$part"
    # A dump cut off half way still unzips; pg_dump's closing line shows it finished.
    case "$(gzip -dc "$part" | tail -n 20)" in
      *"PostgreSQL database dump complete"*) ;;
      *) echo "backup failed: the dump is incomplete" >&2; exit 1 ;;
    esac
    mv "$part" "$out"
    echo "backup written: $out ($(wc -c < "$out" | tr -d ' ') bytes)"
    # Reached only after a good copy, so a broken database never costs an old one.
    copies | sort -r | tail -n "+$((KEEP + 1))" | while IFS= read -r old; do
      rm -f -- "$old"
    done
    ;;
  status)
    newest="$(copies | sort | tail -n 1)"
    if [ -z "$newest" ]; then
      echo "last backup: NONE"
      exit 1
    fi
    count="$(copies | wc -l | tr -d ' ')"
    if [ -n "$(find "$newest" -mmin -1560)" ]; then
      echo "last backup: $(basename "$newest") ($count kept)"
    else
      echo "WARNING: no backup for more than 26 hours, last: $(basename "$newest")"
      exit 1
    fi
    ;;
  *)
    echo "usage: $0 [run|status]" >&2
    exit 2
    ;;
esac
