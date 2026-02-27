#!/usr/bin/env python3
"""
Elastic Lens — Mock APM & Error Data Generator

Generates realistic APM transaction records and correlated error logs
for the Elastic Lens hackathon project. Data spans 30 days and models
real-world traffic patterns including a regression in processPayment.

Usage:
    python generate_data.py                    # Full run
    python generate_data.py --dry-run          # Print stats only
    python generate_data.py --scale 0.01       # 1% of data (for testing)

Environment variables:
    ES_CLOUD_ID  — Elastic Cloud deployment ID
    ES_API_KEY   — API key for authentication
    ES_URL       — Elasticsearch URL (alternative to Cloud ID, e.g. http://localhost:9200)
"""

import argparse
import math
import os
import random
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv
from elasticsearch import Elasticsearch
from elasticsearch.helpers import bulk

# Load .env from project root
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

START_DATE = datetime(2026, 1, 18, 0, 0, 0, tzinfo=timezone.utc)
END_DATE = datetime(2026, 2, 17, 23, 59, 59, tzinfo=timezone.utc)
TOTAL_DAYS = 30

CHUNK_SIZE = 5000

# Latest deployed versions per service
SERVICE_VERSIONS = {
    "checkout-service": "2.4.1",
    "user-service": "3.1.0",
    "inventory-service": "1.8.3",
}

SERVICES = {
    "checkout-service": {
        "functions": {
            "processPayment": {
                "calls_per_day": 47000,
                "base_error_rate": 0.001,
                "current_error_rate": 0.023,
                "error_since": "2026-02-10T09:15:00Z",
                "avg_latency_us": 189000,
                "p99_latency_us": 342000,
                "error_type": "NullPointerException",
                "error_message": "Cannot read property 'transaction_id' of null when parsing Stripe payment response",
                "file_path": "src/checkout/processPayment.ts",
                "file_line": 142,
                "http_method": "POST",
                "url_path": "/api/checkout/pay",
            },
            "validateCart": {
                "calls_per_day": 52000,
                "base_error_rate": 0.002,
                "current_error_rate": 0.002,
                "avg_latency_us": 45000,
                "p99_latency_us": 120000,
                "error_type": "ValidationError",
                "error_message": "Cart validation failed: invalid quantity for item",
                "file_path": "src/checkout/validateCart.ts",
                "file_line": 67,
                "http_method": "POST",
                "url_path": "/api/checkout/validate",
            },
            "calculateTax": {
                "calls_per_day": 12000,
                "base_error_rate": 0.005,
                "current_error_rate": 0.008,
                "avg_latency_us": 310000,
                "p99_latency_us": 450000,
                "error_type": "TimeoutError",
                "error_message": "Tax calculation service timed out after 5000ms",
                "file_path": "src/checkout/calculateTax.ts",
                "file_line": 89,
                "http_method": "POST",
                "url_path": "/api/checkout/tax",
            },
        }
    },
    "user-service": {
        "functions": {
            "getUser": {
                "calls_per_day": 120000,
                "base_error_rate": 0.001,
                "current_error_rate": 0.001,
                "avg_latency_us": 23000,
                "p99_latency_us": 67000,
                "error_type": "NotFoundError",
                "error_message": "User not found with the given ID",
                "file_path": "src/users/getUser.ts",
                "file_line": 34,
                "http_method": "GET",
                "url_path": "/api/users/:id",
            },
            "updateProfile": {
                "calls_per_day": 8000,
                "base_error_rate": 0.003,
                "current_error_rate": 0.003,
                "avg_latency_us": 89000,
                "p99_latency_us": 195000,
                "error_type": "ValidationError",
                "error_message": "Profile update failed: email format invalid",
                "file_path": "src/users/updateProfile.ts",
                "file_line": 112,
                "http_method": "PUT",
                "url_path": "/api/users/:id/profile",
            },
        }
    },
    "inventory-service": {
        "functions": {
            "checkStock": {
                "calls_per_day": 95000,
                "base_error_rate": 0.001,
                "current_error_rate": 0.001,
                "avg_latency_us": 12000,
                "p99_latency_us": 45000,
                "error_type": "DatabaseError",
                "error_message": "Stock query failed: connection pool exhausted",
                "file_path": "src/inventory/checkStock.ts",
                "file_line": 56,
                "http_method": "GET",
                "url_path": "/api/inventory/check",
            },
            "reserveItems": {
                "calls_per_day": 47000,
                "base_error_rate": 0.002,
                "current_error_rate": 0.004,
                "avg_latency_us": 156000,
                "p99_latency_us": 280000,
                "error_type": "ConcurrencyError",
                "error_message": "Stock reservation conflict: item already reserved by another transaction",
                "file_path": "src/inventory/reserveItems.ts",
                "file_line": 178,
                "http_method": "POST",
                "url_path": "/api/inventory/reserve",
            },
        }
    },
}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

ERROR_SINCE_DT = datetime(2026, 2, 10, 9, 15, 0, tzinfo=timezone.utc)


def get_error_rate(service_name: str, func_name: str, func_cfg: dict, ts: datetime) -> float:
    """Return the error rate applicable at the given timestamp."""
    if service_name == "checkout-service" and func_name == "processPayment":
        if ts < ERROR_SINCE_DT:
            return func_cfg["base_error_rate"]
        return func_cfg["current_error_rate"]
    return func_cfg["current_error_rate"]


def sample_latency(avg_us: int, is_error: bool) -> int:
    """Sample latency from a log-normal distribution. Errors are 1.5–3× slower."""
    sigma = 0.4
    mu = math.log(avg_us) - (sigma ** 2) / 2
    latency = random.lognormvariate(mu, sigma)
    if is_error:
        latency *= random.uniform(1.5, 3.0)
    return max(1000, int(latency))


def generate_stack_trace(func_cfg: dict) -> str:
    """Build a realistic-looking stack trace."""
    error_type = func_cfg["error_type"]
    error_msg = func_cfg["error_message"]
    file_path = func_cfg["file_path"]
    file_line = func_cfg["file_line"]
    func_name = file_path.rsplit("/", 1)[-1].replace(".ts", "")

    return (
        f"{error_type}: {error_msg}\n"
        f"    at {func_name} ({file_path}:{file_line})\n"
        f"    at handleRequest ({file_path.rsplit('/', 1)[0]}/index.ts:87)\n"
        f"    at Router.post (/node_modules/express/lib/router/route.js:202)\n"
        f"    at Layer.handle (/node_modules/express/lib/router/layer.js:95)\n"
        f"    at next (/node_modules/express/lib/router/route.js:137)"
    )


def random_timestamp_in_day(day_start: datetime) -> datetime:
    """Return a random timestamp within a 24-hour window, weighted toward business hours."""
    # Weight traffic toward 08:00–20:00 UTC (70% of traffic)
    if random.random() < 0.7:
        hour = random.randint(8, 19)
    else:
        hour = random.choice(list(range(0, 8)) + list(range(20, 24)))
    minute = random.randint(0, 59)
    second = random.randint(0, 59)
    ms = random.randint(0, 999)
    return day_start.replace(hour=hour, minute=minute, second=second, microsecond=ms * 1000)


def status_code_for_result(result: str, http_method: str) -> int:
    if result == "failure":
        return random.choice([500, 502, 503])
    if http_method == "POST":
        return random.choice([200, 201])
    return 200


# ---------------------------------------------------------------------------
# Data Generation
# ---------------------------------------------------------------------------

def generate_all_data(scale: float) -> tuple[list[dict], list[dict]]:
    """Generate APM transactions and correlated error logs."""
    transactions = []
    errors = []

    total_expected_txns = 0
    for svc_name, svc_cfg in SERVICES.items():
        for func_name, func_cfg in svc_cfg["functions"].items():
            total_expected_txns += int(func_cfg["calls_per_day"] * scale * TOTAL_DAYS)
    print(f"Expected total transactions: ~{total_expected_txns:,}")

    for svc_name, svc_cfg in SERVICES.items():
        version = SERVICE_VERSIONS[svc_name]
        for func_name, func_cfg in svc_cfg["functions"].items():
            daily_calls = int(func_cfg["calls_per_day"] * scale)
            if daily_calls < 1:
                daily_calls = 1

            func_txn_count = 0
            func_err_count = 0

            for day_offset in range(TOTAL_DAYS):
                day_start = START_DATE + timedelta(days=day_offset)

                # Add ±15% daily variance
                day_calls = int(daily_calls * random.uniform(0.85, 1.15))

                for _ in range(day_calls):
                    ts = random_timestamp_in_day(day_start)
                    error_rate = get_error_rate(svc_name, func_name, func_cfg, ts)
                    is_error = random.random() < error_rate
                    result = "failure" if is_error else "success"
                    latency = sample_latency(func_cfg["avg_latency_us"], is_error)
                    trace_id = uuid.uuid4().hex[:24]

                    txn = {
                        "_index": "apm_transactions",
                        "@timestamp": ts.isoformat(),
                        "service.name": svc_name,
                        "transaction.name": func_name,
                        "transaction.duration.us": latency,
                        "transaction.result": result,
                        "trace.id": trace_id,
                        "http.request.method": func_cfg["http_method"],
                        "url.path": func_cfg["url_path"],
                        "http.response.status_code": status_code_for_result(result, func_cfg["http_method"]),
                        "source.environment": "production",
                        "labels.version": version,
                    }
                    transactions.append(txn)
                    func_txn_count += 1

                    if is_error:
                        severity = random.choices(
                            ["ERROR", "CRITICAL"],
                            weights=[85, 15],
                        )[0]
                        err = {
                            "_index": "error_logs",
                            "@timestamp": (ts + timedelta(milliseconds=random.randint(1, 500))).isoformat(),
                            "service.name": svc_name,
                            "function.name": func_name,
                            "file.path": func_cfg["file_path"],
                            "file.line": func_cfg["file_line"],
                            "error.type": func_cfg["error_type"],
                            "error.message": func_cfg["error_message"],
                            "error.stack_trace": generate_stack_trace(func_cfg),
                            "trace.id": trace_id,
                            "labels.version": version,
                            "error.severity": severity,
                        }
                        errors.append(err)
                        func_err_count += 1

            print(
                f"  {svc_name}/{func_name}: "
                f"{func_txn_count:,} txns, {func_err_count:,} errors"
            )

    return transactions, errors


# ---------------------------------------------------------------------------
# Elasticsearch Ingestion
# ---------------------------------------------------------------------------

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
        raise SystemExit(1)


def ingest(es: Elasticsearch, docs: list[dict], index_name: str) -> int:
    """Bulk-ingest documents and return the count of successfully indexed docs."""
    success_count = 0
    total = len(docs)
    for i in range(0, total, CHUNK_SIZE):
        chunk = docs[i : i + CHUNK_SIZE]
        success, _ = bulk(es, chunk, raise_on_error=False)
        success_count += success
        pct = min(100, int((i + len(chunk)) / total * 100))
        print(f"    {index_name}: {i + len(chunk):,}/{total:,} ({pct}%)")
    return success_count


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="Generate mock APM data for Elastic Lens")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Generate data and print stats without sending to Elasticsearch",
    )
    parser.add_argument(
        "--scale",
        type=float,
        default=1.0,
        help="Scale factor for calls_per_day (default: 1.0). Use 0.01 for quick testing.",
    )
    args = parser.parse_args()

    print("=" * 60)
    print("Elastic Lens — Data Generator")
    print(f"Date range: {START_DATE.date()} → {END_DATE.date()} ({TOTAL_DAYS} days)")
    print(f"Scale: {args.scale}")
    print(f"Dry run: {args.dry_run}")
    print("=" * 60)

    t0 = time.time()
    print("\nGenerating data...")
    transactions, errors = generate_all_data(args.scale)
    gen_time = time.time() - t0

    print(f"\nGeneration complete in {gen_time:.1f}s")
    print(f"  apm_transactions: {len(transactions):,}")
    print(f"  error_logs:       {len(errors):,}")

    if args.dry_run:
        print("\n[DRY RUN] Skipping Elasticsearch ingestion.")
    else:
        print("\nConnecting to Elasticsearch...")
        es = create_es_client()
        info = es.info()
        print(f"  Connected to cluster: {info['cluster_name']} (v{info['version']['number']})")

        t1 = time.time()
        print("\nIngesting apm_transactions...")
        txn_ok = ingest(es, transactions, "apm_transactions")
        print("Ingesting error_logs...")
        err_ok = ingest(es, errors, "error_logs")
        ingest_time = time.time() - t1

        print(f"\nIngestion complete in {ingest_time:.1f}s")
        print(f"  apm_transactions: {txn_ok:,} indexed")
        print(f"  error_logs:       {err_ok:,} indexed")

    # Summary table
    total_time = time.time() - t0
    print("\n" + "=" * 60)
    print("SUMMARY")
    print("=" * 60)
    print(f"{'Index':<25} {'Generated':>12} {'Status':<10}")
    print("-" * 50)
    print(f"{'apm_transactions':<25} {len(transactions):>12,} {'OK' if not args.dry_run else 'DRY RUN':<10}")
    print(f"{'error_logs':<25} {len(errors):>12,} {'OK' if not args.dry_run else 'DRY RUN':<10}")
    print("-" * 50)
    print(f"{'TOTAL':<25} {len(transactions) + len(errors):>12,}")
    print(f"\nTotal time: {total_time:.1f}s")


if __name__ == "__main__":
    main()
