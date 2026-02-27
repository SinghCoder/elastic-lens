import * as vscode from 'vscode';
import { AgentClient } from '../client/agentClient';
import { MetricsCache } from '../cache/metricsCache';
import { LensConfig, RiskProfile, FunctionMetrics } from '../client/types';
import { parseFunctions } from '../parsers/functionParser';
import { getServiceForFile } from '../config';

export class ProductionHoverProvider implements vscode.HoverProvider {
  constructor(
    private client: AgentClient,
    private cache: MetricsCache,
    private config: LensConfig
  ) {}

  async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken
  ): Promise<vscode.Hover | null> {
    const serviceInfo = getServiceForFile(this.config, document.uri.fsPath);
    if (!serviceInfo) return null;

    const functions = parseFunctions(document);
    const hoveredFn = functions.find(fn =>
      position.line >= fn.range.startLine && position.line <= fn.range.startLine
    );
    if (!hoveredFn) return null;

    try {
      const profiles = await this.client.getRiskProfile(hoveredFn.name);
      if (profiles.length === 0) return null;

      const markdown = buildHoverMarkdown(hoveredFn.name, serviceInfo.service, profiles);
      return new vscode.Hover(markdown);
    } catch {
      return null;
    }
  }
}

function buildHoverMarkdown(
  functionName: string,
  serviceName: string,
  profiles: RiskProfile[]
): vscode.MarkdownString {
  const primary = profiles[0];
  const status = primary.errorRatePct >= 5 ? '🔴' :
    primary.errorRatePct >= 1 ? '🟡' : '🟢';

  const slaStatus = primary.slaP99Ms
    ? (primary.p99LatencyMs > primary.slaP99Ms ? '🔴 SLA VIOLATION' :
       primary.p99LatencyMs > primary.slaP99Ms * 0.8 ? '🟡 Approaching SLA' : '✅ OK')
    : '—';

  const md = new vscode.MarkdownString();
  md.isTrusted = true;
  md.supportHtml = true;

  md.appendMarkdown(`### ${status} ${functionName} — ${serviceName}\n\n`);

  // Metrics table
  md.appendMarkdown(`**Metrics (last 7 days)**\n\n`);
  md.appendMarkdown(`| Metric | Value | Status |\n`);
  md.appendMarkdown(`|--------|-------|--------|\n`);
  md.appendMarkdown(`| Calls | ${formatNumber(primary.totalCalls)} | — |\n`);
  md.appendMarkdown(`| Error Rate | ${primary.errorRatePct}% | ${primary.errorRatePct >= 5 ? '🔴 Critical' : primary.errorRatePct >= 1 ? '🟡 Warning' : '✅ OK'} |\n`);
  md.appendMarkdown(`| Avg Latency | ${primary.avgLatencyMs}ms | ✅ OK |\n`);
  md.appendMarkdown(`| P99 Latency | ${primary.p99LatencyMs}ms | ${slaStatus} |\n\n`);

  // Deployment info
  if (primary.version) {
    md.appendMarkdown(`**Latest Deployment**\n\n`);
    const deployDate = primary.deployedAt ? new Date(primary.deployedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'unknown';
    md.appendMarkdown(`v${primary.version} by ${primary.deployedBy ?? 'unknown'} on ${deployDate}`);
    if (primary.changeSummary) {
      md.appendMarkdown(` — "${primary.changeSummary}"`);
    }
    md.appendMarkdown(`\n\n`);
  }

  // Incident info (deduplicated from LOOKUP JOIN cross-product)
  const seenIncidents = new Set<string>();
  const incidents = profiles.filter(p => {
    if (!p.incidentId || seenIncidents.has(p.incidentId)) return false;
    seenIncidents.add(p.incidentId);
    return true;
  });
  if (incidents.length > 0) {
    md.appendMarkdown(`**Recent Incidents**\n\n`);
    for (const inc of incidents) {
      const sevIcon = inc.severity === 'P1' ? '🔴' : inc.severity === 'P2' ? '🟡' : '⚪';
      md.appendMarkdown(`${sevIcon} ${inc.incidentId} (${inc.severity}, ${inc.durationMinutes}min) — "${inc.incidentTitle}"\n\n`);
      if (inc.rootCause) {
        md.appendMarkdown(`  Root cause: ${inc.rootCause}\n\n`);
      }
    }
  }

  // Team info
  if (primary.team || primary.criticality) {
    md.appendMarkdown(`**Team:** ${primary.team ?? '—'} · **Criticality:** ${primary.criticality ?? '—'}`);
    if (primary.slaP99Ms) {
      md.appendMarkdown(` · **SLA p99:** ${primary.slaP99Ms}ms`);
    }
    md.appendMarkdown(`\n`);
  }

  return md;
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}
