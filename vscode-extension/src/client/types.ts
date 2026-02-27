export type HealthStatus = 'healthy' | 'warning' | 'critical';

export interface ServiceMapping {
  service: string;
  functions: Record<string, { file: string; export: string }>;
}

export interface LensConfig {
  kibana: {
    url: string;
    apiKey: string;
  };
  agentId: string;
  serviceMappings: Record<string, ServiceMapping>;
  thresholds: {
    errorRateWarning: number;
    errorRateCritical: number;
    latencyWarningMultiplier: number;
    minCallsForRelevance: number;
  };
  refreshIntervalSeconds: number;
}

export interface ToolExecutionResponse {
  results: Array<{
    type: string;
    data: {
      columns?: Array<{ name: string; type: string }>;
      values?: any[][];
      [key: string]: any;
    };
    tool_result_id: string;
  }>;
}

export interface ConverseResponse {
  conversation_id: string;
  response: {
    message: string;
  };
}

export interface FunctionMetrics {
  serviceName: string;
  totalCalls: number;
  errors: number;
  errorRatePct: number;
  avgLatencyMs: number;
  p99LatencyMs: number;
  team?: string;
  criticality?: string;
  slaP99Ms?: number;
}

export interface RiskProfile extends FunctionMetrics {
  version?: string;
  deployedAt?: string;
  deployedBy?: string;
  changeSummary?: string;
  incidentId?: string;
  severity?: string;
  incidentTitle?: string;
  rootCause?: string;
  causedByDeployment?: string;
  durationMinutes?: number;
}

export type StreamEventType =
  | 'conversation_id_set'
  | 'conversation_created'
  | 'conversation_updated'
  | 'reasoning'
  | 'tool_call'
  | 'tool_progress'
  | 'tool_result'
  | 'message_chunk'
  | 'message_complete'
  | 'thinking_complete'
  | 'round_complete';

export interface StreamEvent {
  event: StreamEventType;
  data: any;
}

export interface ParsedFunction {
  name: string;
  range: {
    startLine: number;
    startChar: number;
    endLine: number;
    endChar: number;
  };
  isExported: boolean;
}
