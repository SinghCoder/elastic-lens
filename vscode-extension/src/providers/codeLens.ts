import * as vscode from 'vscode';
import { AgentClient } from '../client/agentClient';
import { MetricsCache } from '../cache/metricsCache';
import { FunctionMetrics, LensConfig, HealthStatus } from '../client/types';
import { parseFunctions } from '../parsers/functionParser';
import { getServiceForFile } from '../config';

const log = vscode.window.createOutputChannel('Elastic Lens');

export class ProductionCodeLensProvider implements vscode.CodeLensProvider {
  private _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

  constructor(
    private client: AgentClient,
    private cache: MetricsCache,
    private config: LensConfig
  ) {}

  refresh(): void {
    this.cache.clear();
    this._onDidChangeCodeLenses.fire();
  }

  async provideCodeLenses(document: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.CodeLens[]> {
    log.appendLine(`[CodeLens] provideCodeLenses called for ${document.uri.fsPath}`);
    const serviceInfo = getServiceForFile(this.config, document.uri.fsPath);
    if (!serviceInfo) {
      log.appendLine(`[CodeLens] No service mapping found for this file`);
      return [];
    }
    log.appendLine(`[CodeLens] Matched service: ${serviceInfo.service}`);

    const functions = parseFunctions(document);
    log.appendLine(`[CodeLens] Parsed ${functions.length} exported functions: ${functions.map(f => f.name).join(', ')}`);
    const codeLenses: vscode.CodeLens[] = [];

    // Fetch metrics for all functions in parallel
    const metricsPromises = functions.map(async (fn) => {
      if (token.isCancellationRequested) return null;

      let metrics = this.cache.get(serviceInfo.service, fn.name);
      if (!metrics) {
        try {
          const results = await this.client.getFunctionMetrics(fn.name);
          if (results.length > 0) {
            metrics = results[0];
            this.cache.set(serviceInfo.service, fn.name, metrics);
          }
        } catch (err) {
          log.appendLine(`[CodeLens] Error fetching metrics for ${fn.name}: ${err}`);
        }
      }
      return { fn, metrics };
    });

    const results = await Promise.all(metricsPromises);

    for (const result of results) {
      if (!result || !result.metrics) continue;
      const { fn, metrics } = result;

      const range = new vscode.Range(
        fn.range.startLine, fn.range.startChar,
        fn.range.startLine, fn.range.endChar
      );

      const status = getHealthStatus(metrics, this.config.thresholds);
      const label = formatMetricsLabel(fn.name, metrics, status);

      codeLenses.push(new vscode.CodeLens(range, {
        title: label,
        command: 'elastic-lens.showDetails',
        arguments: [serviceInfo.service, fn.name],
      }));
    }

    return codeLenses;
  }
}

function getHealthStatus(
  metrics: FunctionMetrics,
  thresholds: LensConfig['thresholds']
): HealthStatus {
  if (metrics.errorRatePct >= thresholds.errorRateCritical) return 'critical';
  if (metrics.errorRatePct >= thresholds.errorRateWarning) return 'warning';
  if (metrics.slaP99Ms && metrics.p99LatencyMs > metrics.slaP99Ms) return 'warning';
  return 'healthy';
}

function formatMetricsLabel(
  name: string,
  metrics: FunctionMetrics,
  status: HealthStatus
): string {
  const icon = status === 'critical' ? '🔴' : status === 'warning' ? '🟡' : '🟢';
  const callsDisplay = formatCallCount(metrics.totalCalls);
  const suffix = status === 'critical' ? ' 🔥 HIGH ERROR RATE' :
    status === 'warning' && metrics.slaP99Ms && metrics.p99LatencyMs > metrics.slaP99Ms
      ? ' ⚠ SLA risk' : '';

  return `${icon} ${callsDisplay} calls · ${metrics.errorRatePct}% errors · ${metrics.p99LatencyMs}ms p99${suffix}`;
}

function formatCallCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return count.toString();
}
