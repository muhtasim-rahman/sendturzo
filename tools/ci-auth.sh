#!/usr/bin/env bash
# Purpose: CI helper. Writes the Firebase service-account key from the GitHub secret to a private temp file and exports
#   GOOGLE_APPLICATION_CREDENTIALS and FIREBASE_PROJECT (read from the key itself) to the next workflow steps.
# Added: v1.0.0
# Notes: needs env FIREBASE_SERVICE_ACCOUNT (the whole JSON), RUNNER_TEMP and GITHUB_ENV. Never prints the key. Because the
#   project id comes from the key, no project id is stored in the repo (D-17). The workflow deletes the file afterwards.
set -euo pipefail

: "${FIREBASE_SERVICE_ACCOUNT:?GitHub secret FIREBASE_SERVICE_ACCOUNT is missing or empty}"
: "${RUNNER_TEMP:?RUNNER_TEMP is not set}"
: "${GITHUB_ENV:?GITHUB_ENV is not set}"

key="$RUNNER_TEMP/firebase-sa.json"
umask 077
printf '%s' "$FIREBASE_SERVICE_ACCOUNT" > "$key"

if ! project="$(node -e "
  const j = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
  if (j.type !== 'service_account' || !j.project_id) process.exit(1);
  process.stdout.write(j.project_id);
" "$key")"; then
  rm -f "$key"
  echo "::error::FIREBASE_SERVICE_ACCOUNT is not a service-account JSON key. Paste the whole file as the secret value."
  exit 1
fi

{
  echo "GOOGLE_APPLICATION_CREDENTIALS=$key"
  echo "FIREBASE_PROJECT=$project"
} >> "$GITHUB_ENV"
echo "Service account loaded."
