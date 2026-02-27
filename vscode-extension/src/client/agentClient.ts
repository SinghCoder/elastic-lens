import * as vscode from 'vscode';
import { ToolExecutionResponse, ConverseResponse, FunctionMetrics, RiskProfile, StreamEvent, StreamEventType } from './types';

const log = vscode.window.createOutputChannel('Elastic Lens');

export class AgentClient {
  constructor(
    private kibanaUrl: string,
    private apiKey: string,
    private agentId: string
  ) {
    log.appendLine(`[AgentClient] initialized — ${kibanaUrl}`);
  }

  async executeTool(toolId: string, params: Record<string, any>, signal?: AbortSignal): Promise<ToolExecutionResponse> {
    const url = `${this.kibanaUrl}/api/agent_builder/tools/_execute`;
    log.appendLine(`[executeTool] ${toolId} params=${JSON.stringify(params)}`);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `ApiKey ${this.apiKey}`,
        'Content-Type': 'application/json',
        'kbn-xsrf': 'true',
      },
      body: JSON.stringify({
        tool_id: toolId,
        tool_params: params,
      }),
      signal,
    });

    if (!response.ok) {
      const text = await response.text();
      log.appendLine(`[executeTool] ERROR ${response.status}: ${text}`);
      throw new Error(`Agent Builder API error ${response.status}: ${text}`);
    }

    const result = await response.json() as ToolExecutionResponse;
    log.appendLine(`[executeTool] OK — ${result.results?.length ?? 0} results`);
    return result;
  }

  async converse(message: string, conversationId?: string, signal?: AbortSignal): Promise<ConverseResponse> {
    const url = `${this.kibanaUrl}/api/agent_builder/converse`;
    log.appendLine(`[converse] ${message.substring(0, 80)}`);

    const body: any = {
      input: message,
      agent_id: this.agentId,
    };
    if (conversationId) {
      body.conversation_id = conversationId;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `ApiKey ${this.apiKey}`,
        'Content-Type': 'application/json',
        'kbn-xsrf': 'true',
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const text = await response.text();
      log.appendLine(`[converse] ERROR ${response.status}: ${text}`);
      throw new Error(`Agent Builder API error ${response.status}: ${text}`);
    }

    return response.json() as Promise<ConverseResponse>;
  }

  async converseStream(
    message: string,
    onEvent: (event: StreamEvent) => void,
    conversationId?: string,
    signal?: AbortSignal
  ): Promise<ConverseResponse> {
    const url = `${this.kibanaUrl}/api/agent_builder/converse/async`;
    log.appendLine(`[converseStream] ${message.substring(0, 80)}`);

    const body: any = {
      input: message,
      agent_id: this.agentId,
    };
    if (conversationId) {
      body.conversation_id = conversationId;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `ApiKey ${this.apiKey}`,
        'Content-Type': 'application/json',
        'kbn-xsrf': 'true',
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const text = await response.text();
      log.appendLine(`[converseStream] ERROR ${response.status}: ${text}`);
      throw new Error(`Agent Builder API error ${response.status}: ${text}`);
    }

    let resultConversationId = conversationId ?? '';
    let fullMessage = '';

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Parse SSE events: separated by double newlines
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        let eventType = '';
        let dataStr = '';

        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) {
            eventType = line.slice(7).trim();
          } else if (line.startsWith('data: ')) {
            dataStr += line.slice(6);
          } else if (line.startsWith('data:')) {
            dataStr += line.slice(5);
          }
        }

        if (!eventType || !dataStr) continue;

        try {
          const parsed = JSON.parse(dataStr);
          // API wraps payloads in {"data": {...actual...}} — unwrap
          const eventData = parsed.data ?? parsed;
          log.appendLine(`[converseStream] event=${eventType} keys=${Object.keys(eventData).join(',')}`);

          if (eventType === 'conversation_id_set' || eventType === 'conversation_created') {
            resultConversationId = eventData.conversation_id;
          } else if (eventType === 'message_complete') {
            fullMessage = eventData.message_content;
          }

          onEvent({ event: eventType as StreamEventType, data: eventData });
        } catch (e) {
          log.appendLine(`[converseStream] parse error for event=${eventType}: ${e}`);
        }
      }
    }

    return {
      conversation_id: resultConversationId,
      response: { message: fullMessage },
    };
  }

  private extractEsqlData(response: ToolExecutionResponse): { columns: Array<{ name: string; type: string }>; values: any[][] } {
    const esqlResult = response.results?.find(r => r.type === 'esql_results');
    if (!esqlResult) {
      log.appendLine(`[extractEsqlData] No esql_results found in response`);
      return { columns: [], values: [] };
    }
    return {
      columns: esqlResult.data.columns ?? [],
      values: esqlResult.data.values ?? [],
    };
  }

  async getFunctionMetrics(functionName: string, since?: string): Promise<FunctionMetrics[]> {
    const params: Record<string, any> = { function_name: functionName };
    if (since) params.since = since;

    const response = await this.executeTool('lens.get_function_metrics', params);
    const { columns, values } = this.extractEsqlData(response);

    return values.map(row => ({
      serviceName: this.getField(row, columns, 'service.name') ?? '',
      totalCalls: this.getField(row, columns, 'total_calls') ?? 0,
      errors: this.getField(row, columns, 'errors') ?? 0,
      errorRatePct: this.getField(row, columns, 'error_rate_pct') ?? 0,
      avgLatencyMs: Math.round(this.getField(row, columns, 'avg_latency_ms') ?? 0),
      p99LatencyMs: Math.round(this.getField(row, columns, 'p99_latency_ms') ?? 0),
      team: this.getField(row, columns, 'team'),
      criticality: this.getField(row, columns, 'criticality'),
      slaP99Ms: this.getField(row, columns, 'sla_p99_ms'),
    }));
  }

  async getRiskProfile(functionName: string, since?: string): Promise<RiskProfile[]> {
    const params: Record<string, any> = { function_name: functionName };
    if (since) params.since = since;

    const response = await this.executeTool('lens.get_risk_profile', params);
    const { columns, values } = this.extractEsqlData(response);

    return values.map(row => ({
      serviceName: this.getField(row, columns, 'service.name') ?? '',
      totalCalls: this.getField(row, columns, 'total_calls') ?? 0,
      errors: this.getField(row, columns, 'errors') ?? 0,
      errorRatePct: this.getField(row, columns, 'error_rate_pct') ?? 0,
      avgLatencyMs: Math.round(this.getField(row, columns, 'avg_latency_ms') ?? 0),
      p99LatencyMs: Math.round(this.getField(row, columns, 'p99_latency_ms') ?? 0),
      team: this.getField(row, columns, 'team'),
      criticality: this.getField(row, columns, 'criticality'),
      slaP99Ms: this.getField(row, columns, 'sla_p99_ms'),
      version: this.getField(row, columns, 'version'),
      deployedAt: this.getField(row, columns, 'deployed_at'),
      deployedBy: this.getField(row, columns, 'deployed_by'),
      changeSummary: this.getField(row, columns, 'change_summary'),
      incidentId: this.getField(row, columns, 'incident_id'),
      severity: this.getField(row, columns, 'severity'),
      incidentTitle: this.getField(row, columns, 'title'),
      rootCause: this.getField(row, columns, 'root_cause'),
      causedByDeployment: this.getField(row, columns, 'caused_by_deployment'),
      durationMinutes: this.getField(row, columns, 'duration_minutes'),
    }));
  }

  private getField(row: any[], columns: Array<{ name: string; type: string }>, fieldName: string): any {
    const idx = columns.findIndex(c => c.name === fieldName);
    return idx >= 0 ? row[idx] : undefined;
  }
}
