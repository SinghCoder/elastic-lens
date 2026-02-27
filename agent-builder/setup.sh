#!/bin/bash
set -euo pipefail

# ──────────────────────────────────────────────
# Elastic Lens — Agent Builder Setup Script
# ──────────────────────────────────────────────
# Required env vars:
#   KIBANA_URL  — Base URL of your Kibana instance (e.g. https://my-kibana.cloud.es.io)
#   API_KEY     — Kibana API key with agent_builder privileges
# ──────────────────────────────────────────────

# Load .env from project root if it exists
ENV_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.env"
if [[ -f "$ENV_FILE" ]]; then
  set -a; source "$ENV_FILE"; set +a
fi

if [[ -z "${KIBANA_URL:-}" ]]; then
  echo "ERROR: KIBANA_URL environment variable is not set." >&2
  exit 1
fi

if [[ -z "${API_KEY:-}" ]]; then
  echo "ERROR: API_KEY environment variable is not set." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLS_DIR="${SCRIPT_DIR}/tools"
AGENTS_DIR="${SCRIPT_DIR}/agents"

KIBANA_URL="${KIBANA_URL%/}"  # strip trailing slash

# ── Helper ───────────────────────────────────
post() {
  local endpoint="$1"
  local file="$2"

  local http_code
  http_code=$(curl -s -o /tmp/agent_builder_response.json -w "%{http_code}" \
    -X POST "${KIBANA_URL}${endpoint}" \
    -H "kbn-xsrf: true" \
    -H "Content-Type: application/json" \
    -H "Authorization: ApiKey ${API_KEY}" \
    -d @"${file}")

  if [[ "${http_code}" -ge 200 && "${http_code}" -lt 300 ]]; then
    echo "  ✓ Success (HTTP ${http_code})"
  else
    echo "  ✗ Failed (HTTP ${http_code})" >&2
    cat /tmp/agent_builder_response.json >&2
    echo "" >&2
    exit 1
  fi
}

# ── Create Tools ─────────────────────────────
echo "═══ Creating tools ═══"

for tool_file in "${TOOLS_DIR}"/*.json; do
  tool_name="$(basename "${tool_file}")"
  echo "→ ${tool_name}"
  post "/api/agent_builder/tools" "${tool_file}"
done

echo ""

# ── Create Agent ─────────────────────────────
echo "═══ Creating agent ═══"

for agent_file in "${AGENTS_DIR}"/*.json; do
  agent_name="$(basename "${agent_file}")"
  echo "→ ${agent_name}"
  post "/api/agent_builder/agents" "${agent_file}"
done

echo ""
echo "✅ Elastic Lens agent setup complete!"
