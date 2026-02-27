import { FunctionMetrics } from '../client/types';

interface CacheEntry {
  metrics: FunctionMetrics;
  timestamp: number;
}

export class MetricsCache {
  private cache = new Map<string, CacheEntry>();
  private ttlMs: number;

  constructor(ttlSeconds: number = 300) {
    this.ttlMs = ttlSeconds * 1000;
  }

  private key(service: string, functionName: string): string {
    return `${service}::${functionName}`;
  }

  get(service: string, functionName: string): FunctionMetrics | null {
    const entry = this.cache.get(this.key(service, functionName));
    if (!entry) return null;
    if (Date.now() - entry.timestamp > this.ttlMs) {
      this.cache.delete(this.key(service, functionName));
      return null;
    }
    return entry.metrics;
  }

  set(service: string, functionName: string, metrics: FunctionMetrics): void {
    this.cache.set(this.key(service, functionName), {
      metrics,
      timestamp: Date.now(),
    });
  }

  clear(): void {
    this.cache.clear();
  }
}
