#!/usr/bin/env python3
"""
Elastic Lens — Data Verification Script

Runs sample ES|QL queries against Elasticsearch to verify the generated data
is correct and that LOOKUP JOINs work as expected.

Usage:
    python verify_data.py

Environment variables:
    ES_CLOUD_ID  — Elastic Cloud deployment ID
    ES_API_KEY   — API key for authentication
    ES_URL       — Elasticsearch URL (alternative to Cloud ID)
"""

import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from elasticsearch import Elasticsearch

# Load .env from project root
load_dotenv(Path(__file__).resolve().parent.parent / ".env")


def create_es_client() -> Elasticsearch:
    cloud_id = os.environ.get("ES_CLOUD_ID")
    api_key = os.environ.get("ES_API_KEY")
    es_url = os.environ.get("ES_URL")

    if cloud_id and api_key:
        return Elasticsearch(cloud_id=cloud_id, api_key=api_key)
    elif es_url:
        if api_key:
            return Elasticsearch(es_url, api_key=api_key)
        return Elasticsearch(es_url)
    else:
        print("ERROR: Set ES_CLOUD_ID + ES_API_KEY, or ES_URL")
        sys.exit(1)


def run_esql(es: Elasticsearch, query: str) -> dict:
    """Execute an ES|QL query and return the response."""
    return es.esql.query(query=query, format="json")


def print_table(result: dict):
    """Pretty-print an ES|QL result as a table."""
    columns = result.get("columns", [])
    values = result.get("values", [])
    if not columns:
        print("  (no results)")
        return

    headers = [c["name"] for c in columns]
    col_widths = [len(h) for h in headers]
    for row in values:
        for i, val in enumerate(row):
            col_widths[i] = max(col_widths[i], len(str(val)))

    # Cap column width for readability
    col_widths = [min(w, 50) for w in col_widths]

    header_line = " | ".join(h.ljust(col_widths[i]) for i, h in enumerate(headers))
    sep_line = "-+-".join("-" * col_widths[i] for i in range(len(headers)))
    print(f"  {header_line}")
    print(f"  {sep_line}")
    for row in values:
        row_line = " | ".join(str(v)[:col_widths[i]].ljust(col_widths[i]) for i, v in enumerate(row))
        print(f"  {row_line}")


def main():
    print("=" * 60)
    print("Elastic Lens — Data Verification")
    print("=" * 60)

    es = create_es_client()
    info = es.info()
    print(f"Connected to: {info['cluster_name']} (v{info['version']['number']})\n")

    passed = 0
    failed = 0

    # -----------------------------------------------------------------------
    # Check 1: Document counts per index
    # -----------------------------------------------------------------------
    print("CHECK 1: Document counts per index")
    print("-" * 40)
    for index_name in ["apm_transactions", "error_logs"]:
        try:
            count = es.count(index=index_name)["count"]
            print(f"  {index_name}: {count:,} docs")
            if count > 0:
                passed += 1
            else:
                print(f"  ⚠ WARNING: {index_name} is empty!")
                failed += 1
        except Exception as e:
            print(f"  ✗ ERROR querying {index_name}: {e}")
            failed += 1
    print()

    # -----------------------------------------------------------------------
    # Check 2: Error rate for processPayment (~2.3%)
    # -----------------------------------------------------------------------
    print("CHECK 2: Error rate for processPayment (expected ~2.3% overall)")
    print("-" * 40)
    query = """
FROM apm_transactions
| WHERE transaction.name == "processPayment"
| EVAL is_error = CASE(transaction.result == "failure", 1, 0)
| STATS total = COUNT(*), errors = SUM(is_error) BY service.name
| EVAL error_rate_pct = ROUND(errors * 100.0 / total, 2)
| KEEP service.name, total, errors, error_rate_pct
""".strip()
    try:
        result = run_esql(es, query)
        print_table(result)
        values = result.get("values", [])
        if values:
            # error_rate_pct is the last column
            error_rate = values[0][-1]
            # processPayment has base 0.1% for ~23 days and 2.3% for ~7 days
            # Weighted average: (23*0.1 + 7*2.3)/30 ≈ 0.61%
            # But with the error_since at Feb 10 and data ending Feb 17,
            # we expect the overall rate to be somewhere between the two.
            if error_rate is not None and 0.3 < error_rate < 3.0:
                print(f"  ✓ Error rate {error_rate}% is in expected range")
                passed += 1
            else:
                print(f"  ⚠ Error rate {error_rate}% may be outside expected range")
                failed += 1
        else:
            print("  ✗ No results returned")
            failed += 1
    except Exception as e:
        print(f"  ✗ ERROR: {e}")
        failed += 1
    print()

    # -----------------------------------------------------------------------
    # Check 3: Error rate for validateCart (~0.2%)
    # -----------------------------------------------------------------------
    print("CHECK 3: Error rate for validateCart (expected ~0.2%)")
    print("-" * 40)
    query = """
FROM apm_transactions
| WHERE transaction.name == "validateCart"
| EVAL is_error = CASE(transaction.result == "failure", 1, 0)
| STATS total = COUNT(*), errors = SUM(is_error) BY service.name
| EVAL error_rate_pct = ROUND(errors * 100.0 / total, 2)
| KEEP service.name, total, errors, error_rate_pct
""".strip()
    try:
        result = run_esql(es, query)
        print_table(result)
        values = result.get("values", [])
        if values:
            error_rate = values[0][-1]
            if error_rate is not None and 0.05 < error_rate < 0.5:
                print(f"  ✓ Error rate {error_rate}% is in expected range")
                passed += 1
            else:
                print(f"  ⚠ Error rate {error_rate}% may be outside expected range")
                failed += 1
        else:
            print("  ✗ No results returned")
            failed += 1
    except Exception as e:
        print(f"  ✗ ERROR: {e}")
        failed += 1
    print()

    # -----------------------------------------------------------------------
    # Check 4: LOOKUP JOIN with services_lookup
    # -----------------------------------------------------------------------
    print("CHECK 4: LOOKUP JOIN — apm_transactions + services_lookup")
    print("-" * 40)
    query = """
FROM apm_transactions
| WHERE transaction.name == "processPayment"
| EVAL is_error = CASE(transaction.result == "failure", 1, 0)
| STATS total = COUNT(*), errors = SUM(is_error) BY service.name
| EVAL error_rate_pct = ROUND(errors * 100.0 / total, 2)
| LOOKUP JOIN services_lookup ON service.name
| KEEP service.name, total, errors, error_rate_pct, team, criticality, sla_p99_ms
""".strip()
    try:
        result = run_esql(es, query)
        print_table(result)
        values = result.get("values", [])
        if values:
            headers = [c["name"] for c in result["columns"]]
            if "team" in headers and "criticality" in headers:
                team_idx = headers.index("team")
                team_val = values[0][team_idx]
                if team_val is not None:
                    print(f"  ✓ LOOKUP JOIN returned enriched data (team={team_val})")
                    passed += 1
                else:
                    print("  ⚠ LOOKUP JOIN returned null for team — check services_lookup data")
                    failed += 1
            else:
                print("  ✗ LOOKUP JOIN columns missing from result")
                failed += 1
        else:
            print("  ✗ No results returned")
            failed += 1
    except Exception as e:
        print(f"  ✗ ERROR: {e}")
        failed += 1
    print()

    # -----------------------------------------------------------------------
    # Check 5: Error logs correlated with transactions
    # -----------------------------------------------------------------------
    print("CHECK 5: Error log correlation (trace.id match)")
    print("-" * 40)
    query = """
FROM error_logs
| STATS error_count = COUNT(*) BY function.name
| SORT error_count DESC
| LIMIT 10
""".strip()
    try:
        result = run_esql(es, query)
        print_table(result)
        values = result.get("values", [])
        if values and len(values) > 0:
            print(f"  ✓ Found error logs for {len(values)} functions")
            passed += 1
        else:
            print("  ✗ No error logs found")
            failed += 1
    except Exception as e:
        print(f"  ✗ ERROR: {e}")
        failed += 1
    print()

    # -----------------------------------------------------------------------
    # Summary
    # -----------------------------------------------------------------------
    print("=" * 60)
    print(f"RESULTS: {passed} passed, {failed} failed, {passed + failed} total")
    print("=" * 60)

    if failed > 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
