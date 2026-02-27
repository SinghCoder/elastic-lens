import * as assert from 'assert';
import { MetricsCache } from '../src/cache/metricsCache';
import { FunctionMetrics } from '../src/client/types';

suite('Elastic Lens Tests', () => {
  test('MetricsCache stores and retrieves metrics', () => {
    const cache = new MetricsCache(300);
    const metrics: FunctionMetrics = {
      serviceName: 'checkout-service',
      totalCalls: 47000,
      errors: 1081,
      errorRatePct: 2.3,
      avgLatencyMs: 189,
      p99LatencyMs: 342,
      team: 'payments-team',
      criticality: 'CRITICAL',
      slaP99Ms: 500,
    };

    cache.set('checkout-service', 'processPayment', metrics);
    const retrieved = cache.get('checkout-service', 'processPayment');
    assert.deepStrictEqual(retrieved, metrics);
  });

  test('MetricsCache returns null for missing entries', () => {
    const cache = new MetricsCache(300);
    const result = cache.get('unknown-service', 'unknownFn');
    assert.strictEqual(result, null);
  });

  test('MetricsCache expires after TTL', async () => {
    const cache = new MetricsCache(0.001); // 1ms TTL
    const metrics: FunctionMetrics = {
      serviceName: 'test',
      totalCalls: 100,
      errors: 1,
      errorRatePct: 1,
      avgLatencyMs: 50,
      p99LatencyMs: 100,
    };

    cache.set('test', 'fn', metrics);
    await new Promise(resolve => setTimeout(resolve, 10));
    const result = cache.get('test', 'fn');
    assert.strictEqual(result, null);
  });
});
