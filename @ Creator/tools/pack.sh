#!/usr/bin/env bash
# Purpose: pack the project into one zip for the AI chat or a backup: every file, no wrapper folder,
#   nothing that .gitignore excludes (scratch folders, .env files, old zips, node_modules).
# Added: v1.0.0
# Notes: usage `bash "@ Creator/tools/pack.sh" [output-dir]`. Output goes to "@ Versions/" by default (git-ignored).
#   The zip is named after public/app.json, for example v1_0_0.zip. Needs zip and node. Uses git when
#   available (tracked plus untracked-but-not-ignored files), otherwise falls back to find.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
version="$(node -p "JSON.parse(require('fs').readFileSync('public/app.json','utf8')).version")"
out_dir="${1:-@ Versions}"
zip_name="v${version//./_}.zip"
mkdir -p "$out_dir"
out="$(cd "$out_dir" && pwd)/$zip_name"
rm -f "$out"

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git ls-files -co --exclude-standard -z | xargs -0 zip -X -q "$out" --
else
  find . -type f \
    -not -path './.git/*' -not -path './node_modules/*' -not -path './@ Versions/*' -not -path './@ TEST/*' \
    -not -path './.temp_files/*' -not -path '*/.wrangler/*' -not -path '*/.firebase/*' \
    -not -name '*.env' -not -name '.env' -not -name '.env.*' -not -name '*.zip' -not -name '*.log' \
    -not -name '.DS_Store' -not -name 'Thumbs.db' -print0 \
    | sed -z 's|^\./||' | xargs -0 zip -X -q "$out" --
  # keep .env.example, which the patterns above skipped
  [ -f .env.example ] && zip -X -q "$out" .env.example || true
fi

echo "Packed $(unzip -Z1 "$out" | wc -l | tr -d ' ') files into $out"
