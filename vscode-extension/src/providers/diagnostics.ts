import * as vscode from 'vscode';
import { AgentClient } from '../client/agentClient';
import { MetricsCache } from '../cache/metricsCache';
import { FunctionMetrics, LensConfig } from '../client/types';
import { parseFunctions } from '../parsers/functionParser';
import { getServiceForFile } from '../config';

export class ProductionDiagnosticsProvider {
  private diagnosticCollection: vscode.DiagnosticCollection;

  constructor(
    private client: AgentClient,
    private cache: MetricsCache,
    private config: LensConfig
  ) {
    this.diagnosticCollection = vscode.languages.createDiagnosticCollection('elastic-lens');
  }

  async updateDiagnostics(document: vscode.TextDocument): Promise<void> {
    const serviceInfo = getServiceForFile(this.config, document.uri.fsPath);
    if (!serviceInfo) {
      this.diagnosticCollection.delete(document.uri);
      return;
    }

    const functions = parseFunctions(document);
    const diagnostics: vscode.Diagnostic[] = [];

    for (const fn of functions) {
      let metrics = this.cache.get(serviceInfo.service, fn.name);
      if (!metrics) {
        try {
          const results = await this.client.getFunctionMetrics(fn.name);
          if (results.length > 0) {
            metrics = results[0];
            this.cache.set(serviceInfo.service, fn.name, metrics);
          }
        } catch {
          continue;
        }
      }

      if (!metrics) continue;
      if (metrics.totalCalls < this.config.thresholds.minCallsForRelevance) continue;

      const range = new vscode.Range(
        fn.range.startLine, fn.range.startChar,
        fn.range.startLine, fn.range.endChar
      );

      // High error rate
      if (metrics.errorRatePct >= this.config.thresholds.errorRateCritical) {
        diagnostics.push({
          range,
          message: `🔴 Elastic Lens: ${fn.name} has ${metrics.errorRatePct}% error rate (${metrics.errors} errors in ${metrics.totalCalls} calls). Critical threshold: ${this.config.thresholds.errorRateCritical}%`,
          severity: vscode.DiagnosticSeverity.Error,
          source: 'Elastic Lens',
        });
      } else if (metrics.errorRatePct >= this.config.thresholds.errorRateWarning) {
        diagnostics.push({
          range,
          message: `🟡 Elastic Lens: ${fn.name} has ${metrics.errorRatePct}% error rate (${metrics.errors} errors in ${metrics.totalCalls} calls). Warning threshold: ${this.config.thresholds.errorRateWarning}%`,
          severity: vscode.DiagnosticSeverity.Warning,
          source: 'Elastic Lens',
        });
      }

      // SLA violation
      if (metrics.slaP99Ms && metrics.p99LatencyMs > metrics.slaP99Ms) {
        diagnostics.push({
          range,
          message: `⚠ Elastic Lens: ${fn.name} p99 latency (${metrics.p99LatencyMs}ms) exceeds SLA (${metrics.slaP99Ms}ms)`,
          severity: vscode.DiagnosticSeverity.Warning,
          source: 'Elastic Lens',
        });
      }
    }

    this.diagnosticCollection.set(document.uri, diagnostics);
  }

  dispose(): void {
    this.diagnosticCollection.dispose();
  }
}
