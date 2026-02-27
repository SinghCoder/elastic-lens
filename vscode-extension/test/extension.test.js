"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const assert = __importStar(require("assert"));
const metricsCache_1 = require("../src/cache/metricsCache");
suite('Elastic Lens Tests', () => {
    test('MetricsCache stores and retrieves metrics', () => {
        const cache = new metricsCache_1.MetricsCache(300);
        const metrics = {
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
        const cache = new metricsCache_1.MetricsCache(300);
        const result = cache.get('unknown-service', 'unknownFn');
        assert.strictEqual(result, null);
    });
    test('MetricsCache expires after TTL', async () => {
        const cache = new metricsCache_1.MetricsCache(0.001); // 1ms TTL
        const metrics = {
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
//# sourceMappingURL=extension.test.js.map