#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CODE_CMD="code"
OFFLINE_ONLY=0
DO_BUILD=0

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Installs the Engineering Workbench .vsix extensions into VS Code in dependency order.

Options:
  --build          Run 'npm run package' before installing
  --offline-only   Install only the local .vsix files (skip the team-starter-pack Marketplace bundle)
  --code-cmd CMD   VS Code CLI command to use (default: code; e.g. code-insiders)
  -h, --help       Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build)
      DO_BUILD=1
      shift
      ;;
    --offline-only)
      OFFLINE_ONLY=1
      shift
      ;;
    --code-cmd)
      CODE_CMD="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! command -v "$CODE_CMD" >/dev/null 2>&1; then
  echo "Error: '$CODE_CMD' CLI not found on PATH. In VS Code, run 'Shell Command: Install code command in PATH'." >&2
  exit 1
fi

if [[ "$DO_BUILD" -eq 1 ]]; then
  echo "Packaging extensions..."
  (cd "$ROOT_DIR" && npm run package)
fi

install_vsix() {
  local dir="$1"
  local pattern="$2"
  local required="${3:-required}"
  local vsix
  vsix="$(ls -1t "$ROOT_DIR/$dir"/$pattern 2>/dev/null | head -n 1 || true)"
  if [[ -z "$vsix" ]]; then
    if [[ "$required" == "optional" ]]; then
      echo "Skipping $pattern (not included in this release)."
      return 0
    fi
    echo "Error: No .vsix found matching $dir/$pattern (run 'npm run package' first)." >&2
    return 1
  fi
  echo "Installing $(basename "$vsix")..."
  "$CODE_CMD" --install-extension "$vsix" --force
}

# 1. Base extension (owns the shared Engineering Workbench Radar Activity Bar container)
install_vsix "extensions/single-pane" "engineering-workbench-*.vsix"

# 2. Domain extensions (depend on engineering-workbench)
install_vsix "extensions/sim-domain" "team-sim-domain-*.vsix" optional

# 3. Curated Marketplace starter pack (requires Marketplace access)
if [[ "$OFFLINE_ONLY" -eq 0 ]]; then
  install_vsix "extensions/starter-pack" "team-starter-pack-*.vsix" optional
else
  echo "Skipping team-starter-pack (--offline-only)."
fi

echo "Done. Reload VS Code to activate updated extensions."
