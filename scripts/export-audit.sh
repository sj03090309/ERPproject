#!/usr/bin/env bash
# Dedicated collector host only. Never run with the application's credentials.
set -euo pipefail
: "${PGSERVICE:?Configure a dedicated napum_audit_reader login in pg_service.conf}"
: "${AUDIT_BUCKET:?Separate security account S3 Object Lock bucket required}"
: "${AUDIT_KMS_KEY:?Separate security account KMS key ARN required}"
: "${AUDIT_RETAIN_UNTIL:?Set retention date approved in the retention policy}"
: "${AFTER_ID:?Last independently archived ID, or 0 for the first export}"
: "${EXPECTED_PREVIOUS_HASH:?Last independently archived hash, or 64 zeroes}"
[[ "$AFTER_ID" =~ ^[0-9]+$ ]] || exit 2
[[ "$EXPECTED_PREVIOUS_HASH" =~ ^[0-9a-f]{64}$ ]] || exit 2
export PGSSLMODE=verify-full
export AWS_PAGER=""
TASK_AUDIT_DIR=$(mktemp -d)
trap 'rm -rf "$TASK_AUDIT_DIR"' EXIT
psql --no-psqlrc --set ON_ERROR_STOP=1 --quiet --tuples-only --no-align \
  --command "SELECT row_to_json(e) FROM (SELECT * FROM app.security_events WHERE id > $AFTER_ID ORDER BY id LIMIT 10000) e" \
  > "$TASK_AUDIT_DIR/events.jsonl"
if [[ ! -s "$TASK_AUDIT_DIR/events.jsonl" ]]; then exit 0; fi
node "$(dirname "$0")/verify-audit.mjs" "$TASK_AUDIT_DIR/events.jsonl" "$EXPECTED_PREVIOUS_HASH" > "$TASK_AUDIT_DIR/checkpoint.json"
TASK_AUDIT_LAST=$(node -e 'const fs=require("node:fs");console.log(JSON.parse(fs.readFileSync(process.argv[1],"utf8")).lastId)' "$TASK_AUDIT_DIR/checkpoint.json")
TASK_AUDIT_KEY="audit/$AFTER_ID-$TASK_AUDIT_LAST"
# Compliance mode + an independently owned bucket/key. A failed upload never
# advances a checkpoint; retries use the same range and preserve every version.
for TASK_AUDIT_FILE in events.jsonl checkpoint.json; do
  aws s3api put-object --bucket "$AUDIT_BUCKET" --key "$TASK_AUDIT_KEY/$TASK_AUDIT_FILE" \
    --body "$TASK_AUDIT_DIR/$TASK_AUDIT_FILE" --server-side-encryption aws:kms --ssekms-key-id "$AUDIT_KMS_KEY" \
    --object-lock-mode COMPLIANCE --object-lock-retain-until-date "$AUDIT_RETAIN_UNTIL" >/dev/null
done
cat "$TASK_AUDIT_DIR/checkpoint.json"
