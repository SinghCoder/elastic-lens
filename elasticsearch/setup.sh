#!/bin/bash
set -euo pipefail

# Load .env from project root if it exists
ENV_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.env"
if [[ -f "$ENV_FILE" ]]; then
  set -a; source "$ENV_FILE"; set +a
fi

ES_URL="${ES_URL:-http://localhost:9200}"
ES_API_KEY="${ES_API_KEY:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INDICES_DIR="$SCRIPT_DIR/indices"
DATA_DIR="$SCRIPT_DIR/data"

curl_cmd() {
  local method="$1"
  local url="$2"
  shift 2

  local -a headers=(-H "Content-Type: application/json")
  if [[ -n "$ES_API_KEY" ]]; then
    headers+=(-H "Authorization: ApiKey $ES_API_KEY")
  fi

  curl -s -f -X "$method" "${headers[@]}" "$@" "$url"
}

echo "=== Elastic Lens Setup ==="
echo "Elasticsearch URL: $ES_URL"
echo ""

# --- Create indices ---
INDICES="apm_transactions error_logs services_lookup deployments_lookup incidents_lookup endpoints_lookup"

for index in $INDICES; do
  mapping_file="$INDICES_DIR/${index}.json"
  echo "Creating index: $index"
  if curl_cmd PUT "$ES_URL/$index" -d @"$mapping_file" > /dev/null 2>&1; then
    echo "  ✓ $index created"
  else
    echo "  ⚠ $index may already exist or failed (continuing)"
  fi
done

echo ""

# --- Bulk-index lookup data ---
LOOKUP_INDICES="services_lookup deployments_lookup incidents_lookup endpoints_lookup"
LOOKUP_FILES="services.json deployments.json incidents.json endpoints.json"

set -- $LOOKUP_FILES
for index in $LOOKUP_INDICES; do
  data_file="$DATA_DIR/$1"
  shift
  echo "Indexing data into: $index"

  # Build NDJSON bulk payload from JSON array
  bulk_payload=""
  while IFS= read -r doc; do
    bulk_payload+='{"index":{}}'$'\n'
    bulk_payload+="$doc"$'\n'
  done < <(python3 -c "
import json, sys
with open('$data_file') as f:
    for doc in json.load(f):
        print(json.dumps(doc, separators=(',', ':')))
")

  response=$(echo -n "$bulk_payload" | curl_cmd POST "$ES_URL/$index/_bulk" --data-binary @-)
  errors=$(echo "$response" | python3 -c "import json,sys; print(json.load(sys.stdin).get('errors', True))")

  if [[ "$errors" == "False" ]]; then
    count=$(echo "$response" | python3 -c "import json,sys; print(len(json.load(sys.stdin)['items']))")
    echo "  ✓ $count documents indexed into $index"
  else
    echo "  ⚠ Some errors occurred indexing into $index"
    echo "$response" | python3 -c "
import json, sys
data = json.load(sys.stdin)
for item in data.get('items', []):
    op = item.get('index', {})
    if op.get('error'):
        print(f\"    Error: {op['error']['reason']}\")
" 2>/dev/null || true
  fi
done

echo ""
echo "=== Setup complete ==="
