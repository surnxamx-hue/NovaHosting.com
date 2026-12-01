#!/usr/bin/env bash
set -euo pipefail

# NOVA Public Web Hosting — Production Release Hardening & Packaging Script
#
# Modes:
#   1) Prune deployed release directory (removes install/ and tests/):
#      bash nova-hosting/infrastructure/scripts/harden-release.sh --release-dir=/var/www/nova-hosting [--dry-run]
#   2) Build hardened release ZIP (excludes install/, tests/, .env, storage/, .aistudio/, *.zip, .git/):
#      bash nova-hosting/infrastructure/scripts/harden-release.sh --source-dir=nova-hosting --pack-zip=nova-hosting-php82-multinode.zip [--dry-run]

DRY_RUN=0
RELEASE_DIR=""
SOURCE_DIR=""
PACK_ZIP=""

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --release-dir=*) RELEASE_DIR="${arg#*=}" ;;
    --source-dir=*) SOURCE_DIR="${arg#*=}" ;;
    --pack-zip=*) PACK_ZIP="${arg#*=}" ;;
    -h|--help)
      grep '^#' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

prune_non_prod() {
  local target_root="$1"
  local dry="$2"
  for target in install tests; do
    local full="${target_root%/}/${target}"
    if [ -e "$full" ]; then
      if [ "$dry" = "1" ]; then
        echo "[dry-run] Would remove non-production directory: ${full}"
      else
        rm -rf "$full"
        echo "[harden-release] Removed non-production directory: ${full}"
      fi
    else
      echo "[harden-release] Already absent: ${full}"
    fi
  done
}

if [ -n "$PACK_ZIP" ]; then
  SOURCE_DIR="${SOURCE_DIR:-nova-hosting}"
  if [ ! -d "$SOURCE_DIR" ] || [ ! -f "${SOURCE_DIR%/}/public/index.php" ]; then
    echo "ERROR: Valid --source-dir=<nova-hosting dir> is required." >&2
    exit 1
  fi
  command -v zip >/dev/null 2>&1 || { echo "ERROR: zip CLI is required." >&2; exit 2; }
  command -v zipinfo >/dev/null 2>&1 || { echo "ERROR: zipinfo CLI is required." >&2; exit 2; }

  ABS_SRC="$(cd "$SOURCE_DIR" && pwd)"
  ABS_OUT_DIR="$(cd "$(dirname "$PACK_ZIP")" && pwd)"
  OUT_ZIP="${ABS_OUT_DIR}/$(basename "$PACK_ZIP")"

  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] Would stage ${ABS_SRC}, prune install/ and tests/, exclude .env/storage/.aistudio/*.zip, and pack ${OUT_ZIP}"
    exit 0
  fi

  STAGE_DIR="$(mktemp -d /tmp/nova_release_pack_XXXXXX)"
  trap 'rm -rf "$STAGE_DIR"' EXIT
  mkdir -p "${STAGE_DIR}/nova-hosting"

  # Copy clean application tree without runtime secrets, DBs, or nested archives
  tar -C "$ABS_SRC" \
    --exclude='.env' \
    --exclude='.env.local' \
    --exclude='.env.production' \
    --exclude='storage' \
    --exclude='.aistudio' \
    --exclude='.git' \
    --exclude='*.zip' \
    --exclude='*.db' \
    --exclude='*.db-wal' \
    --exclude='*.db-shm' \
    --exclude='.DS_Store' \
    -cf - . | tar -C "${STAGE_DIR}/nova-hosting" -xf -

  prune_non_prod "${STAGE_DIR}/nova-hosting" "0"

  TMP_ZIP="${STAGE_DIR}/release.zip"
  (cd "$STAGE_DIR" && zip -qr "$TMP_ZIP" nova-hosting)

  LEAKS="$(zipinfo -1 "$TMP_ZIP" | grep -E '(^|/)(install|tests)/|\.env$|/storage/|\.aistudio/|\.zip$' || true)"
  if [ -n "$LEAKS" ]; then
    echo "ERROR: Hardened ZIP audit detected forbidden paths:" >&2
    echo "$LEAKS" >&2
    exit 3
  fi

  mv -f "$TMP_ZIP" "$OUT_ZIP"
  chmod 644 "$OUT_ZIP"
  ZIP_SHA="$(sha256sum "$OUT_ZIP" | awk '{print $1}')"
  echo "[harden-release] Built clean release ZIP: ${OUT_ZIP}"
  echo "[harden-release] SHA-256: ${ZIP_SHA}"
  exit 0
fi

if [ -z "$RELEASE_DIR" ] || [ ! -d "$RELEASE_DIR" ]; then
  echo "ERROR: Valid --release-dir=<path> or --pack-zip=<out.zip> is required." >&2
  exit 1
fi

prune_non_prod "$RELEASE_DIR" "$DRY_RUN"
