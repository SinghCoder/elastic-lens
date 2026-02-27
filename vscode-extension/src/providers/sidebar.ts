import * as vscode from 'vscode';
import { AgentClient } from '../client/agentClient';
import { LensConfig, StreamEvent } from '../client/types';
import { getServiceForFile } from '../config';

export class SidebarProvider implements vscode.WebviewViewProvider {
  private _view?: vscode.WebviewView;
  private conversationId?: string;
  private _viewReady: Promise<void>;
  private _resolveViewReady!: () => void;

  constructor(
    private client: AgentClient,
    private config: LensConfig,
    private extensionUri: vscode.Uri
  ) {
    this._viewReady = new Promise(resolve => { this._resolveViewReady = resolve; });
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
    };

    webviewView.webview.html = this.getHtml();

    webviewView.webview.onDidReceiveMessage(async (message) => {
      if (message.type === 'ask') {
        await this.handleQuestion(message.question);
      } else if (message.type === 'ready') {
        this._resolveViewReady();
      }
    });
  }

  async showFunctionDetails(service: string, functionName: string): Promise<void> {
    await vscode.commands.executeCommand('elastic-lens.sidebar.focus');
    await this._viewReady;
    if (!this._view) return;

    this._view.webview.postMessage({ type: 'loading' });

    try {
      const profiles = await this.client.getRiskProfile(functionName);
      this._view.webview.postMessage({
        type: 'riskProfile',
        data: { service, functionName, profiles },
      });
    } catch (err: any) {
      this._view.webview.postMessage({
        type: 'error',
        message: err.message,
      });
    }
  }

  private async handleQuestion(question: string): Promise<void> {
    if (!this._view) return;

    this._view.webview.postMessage({ type: 'userMessage', text: question });
    this._view.webview.postMessage({ type: 'streamStart' });

    try {
      const response = await this.client.converseStream(
        question,
        (event: StreamEvent) => {
          if (!this._view) return;

          switch (event.event) {
            case 'reasoning':
              if (!event.data.transient) {
                this._view.webview.postMessage({
                  type: 'streamStep',
                  text: '🧠 ' + (event.data.reasoning || 'Thinking...'),
                });
              }
              break;
            case 'tool_call':
              this._view.webview.postMessage({
                type: 'streamStep',
                text: '🔧 Querying ' + this.formatToolName(event.data.tool_id) + '...',
              });
              break;
            case 'tool_result':
              this._view.webview.postMessage({
                type: 'streamStep',
                text: '📊 Processing results...',
              });
              break;
            case 'message_chunk':
              this._view.webview.postMessage({
                type: 'streamChunk',
                chunk: event.data.text_chunk,
              });
              break;
            case 'message_complete':
              this._view.webview.postMessage({
                type: 'streamComplete',
                fullText: event.data.message_content,
              });
              break;
          }
        },
        this.conversationId
      );
      this.conversationId = response.conversation_id;
    } catch (err: any) {
      this._view.webview.postMessage({
        type: 'error',
        message: err.message,
      });
    }
  }

  private formatToolName(toolId: string): string {
    const name = toolId.replace(/^lens[_.]/, '');
    return name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  private getHtml(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Elastic Lens</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background);
      padding: 12px;
      margin: 0;
    }
    h2 { font-size: 14px; margin: 0 0 12px 0; color: var(--vscode-foreground); }
    .status { margin-bottom: 16px; }
    .status-badge {
      display: inline-block; padding: 2px 8px; border-radius: 4px;
      font-size: 11px; font-weight: 600;
    }
    .status-critical { background: #d32f2f; color: white; }
    .status-warning { background: #f9a825; color: black; }
    .status-healthy { background: #388e3c; color: white; }
    .metric-grid {
      display: grid; grid-template-columns: 1fr 1fr;
      gap: 8px; margin-bottom: 16px;
    }
    .metric-card {
      background: var(--vscode-editor-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px; padding: 8px;
    }
    .metric-label { font-size: 10px; text-transform: uppercase; color: var(--vscode-descriptionForeground); }
    .metric-value { font-size: 18px; font-weight: 600; }
    .content {
      background: var(--vscode-editor-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px; padding: 12px; margin-bottom: 12px;
      white-space: pre-wrap; font-size: 12px; line-height: 1.5;
    }
    .user-msg {
      background: var(--vscode-button-background); color: var(--vscode-button-foreground);
      border-radius: 12px 12px 4px 12px; padding: 8px 12px;
      margin: 12px 0 8px 24px; font-size: 12px; line-height: 1.4; text-align: right;
    }
    .agent-msg {
      background: var(--vscode-editor-background);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px 12px 12px 12px; padding: 12px; margin-bottom: 12px;
      font-size: 12px; line-height: 1.5;
    }
    /* Markdown-rendered content inside agent messages */
    .agent-msg h2 { font-size: 14px; margin: 12px 0 6px 0; font-weight: 700; }
    .agent-msg h3 { font-size: 13px; margin: 10px 0 4px 0; font-weight: 600; }
    .agent-msg h4 { font-size: 12px; margin: 8px 0 4px 0; font-weight: 600; }
    .agent-msg p { margin: 4px 0; }
    .agent-msg strong { font-weight: 700; }
    .agent-msg em { font-style: italic; }
    .agent-msg code {
      background: var(--vscode-textCodeBlock-background);
      padding: 1px 4px; border-radius: 3px; font-size: 11px;
      font-family: var(--vscode-editor-font-family);
    }
    .agent-msg pre {
      background: var(--vscode-textCodeBlock-background);
      padding: 8px; border-radius: 4px; overflow-x: auto;
      margin: 6px 0;
    }
    .agent-msg pre code { background: none; padding: 0; }
    .agent-msg table {
      border-collapse: collapse; width: 100%; margin: 6px 0; font-size: 11px;
    }
    .agent-msg th, .agent-msg td {
      border: 1px solid var(--vscode-panel-border);
      padding: 4px 8px; text-align: left;
    }
    .agent-msg th {
      background: var(--vscode-textCodeBlock-background); font-weight: 600;
    }
    .agent-msg ul, .agent-msg ol { margin: 4px 0; padding-left: 20px; }
    .agent-msg li { margin: 2px 0; }
    .agent-msg hr { border: none; border-top: 1px solid var(--vscode-panel-border); margin: 8px 0; }
    .step-indicator {
      display: flex; align-items: center; gap: 8px;
      padding: 6px 0; font-size: 11px;
      color: var(--vscode-descriptionForeground);
      animation: fadeIn 0.3s ease;
    }
    .step-indicator .spinner-sm {
      width: 12px; height: 12px;
      border: 2px solid var(--vscode-descriptionForeground);
      border-top-color: transparent; border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    .input-area {
      position: sticky; bottom: 0; display: flex; gap: 4px;
      margin-top: 12px; padding: 8px 0;
      background: var(--vscode-sideBar-background);
    }
    input {
      flex: 1; background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border);
      padding: 6px 8px; border-radius: 4px; font-size: 12px;
    }
    button {
      background: var(--vscode-button-background); color: var(--vscode-button-foreground);
      border: none; padding: 6px 12px; border-radius: 4px;
      cursor: pointer; font-size: 12px;
    }
    button:hover { background: var(--vscode-button-hoverBackground); }
    .loading { text-align: center; padding: 20px; color: var(--vscode-descriptionForeground); }
    .spinner {
      display: inline-block; width: 16px; height: 16px;
      border: 2px solid var(--vscode-descriptionForeground);
      border-top-color: transparent; border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <h2>🔦 Elastic Lens</h2>
  <div id="content">
    <div class="loading">
      <p>Open a file with <code>.elastic-lens.json</code> mappings to see production metrics.</p>
    </div>
  </div>

  <div class="input-area">
    <input type="text" id="questionInput" placeholder="Ask about production..." />
    <button onclick="askQuestion()">Ask</button>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    const contentEl = document.getElementById('content');
    const inputEl = document.getElementById('questionInput');
    let hasContent = false;
    let streamDiv = null;
    let streamStepsEl = null;
    let streamTextEl = null;
    let streamBuffer = '';

    function askQuestion() {
      const question = inputEl.value.trim();
      if (!question) return;
      vscode.postMessage({ type: 'ask', question });
      inputEl.value = '';
    }

    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') askQuestion();
    });

    vscode.postMessage({ type: 'ready' });

    function removeLoading() {
      const loader = document.getElementById('chat-loading');
      if (loader) loader.remove();
    }

    function scrollToBottom() {
      window.scrollTo(0, document.body.scrollHeight);
    }

    window.addEventListener('message', (event) => {
      const msg = event.data;
      switch (msg.type) {
        case 'userMessage': {
          if (!hasContent) { contentEl.innerHTML = ''; hasContent = true; }
          const div = document.createElement('div');
          div.className = 'user-msg';
          div.textContent = msg.text;
          contentEl.appendChild(div);
          scrollToBottom();
          break;
        }
        case 'loading': {
          removeLoading();
          const loader = document.createElement('div');
          loader.id = 'chat-loading';
          loader.className = 'loading';
          loader.innerHTML = '<div class="spinner"></div><p>Querying production...</p>';
          contentEl.appendChild(loader);
          scrollToBottom();
          break;
        }
        case 'streamStart': {
          removeLoading();
          if (!hasContent) { contentEl.innerHTML = ''; hasContent = true; }
          streamDiv = document.createElement('div');
          streamDiv.className = 'agent-msg';
          streamStepsEl = document.createElement('div');
          streamStepsEl.className = 'stream-steps';
          streamStepsEl.innerHTML = '<div class="step-indicator"><div class="spinner-sm"></div><span>Analyzing...</span></div>';
          streamDiv.appendChild(streamStepsEl);
          streamTextEl = document.createElement('div');
          streamTextEl.style.display = 'none';
          streamDiv.appendChild(streamTextEl);
          streamBuffer = '';
          contentEl.appendChild(streamDiv);
          scrollToBottom();
          break;
        }
        case 'streamStep': {
          if (streamStepsEl) {
            streamStepsEl.innerHTML = '<div class="step-indicator"><div class="spinner-sm"></div><span>' + escapeHtml(msg.text) + '</span></div>';
          }
          scrollToBottom();
          break;
        }
        case 'streamChunk': {
          if (streamStepsEl) {
            streamStepsEl.style.display = 'none';
          }
          if (streamTextEl) {
            streamTextEl.style.display = 'block';
            streamBuffer += msg.chunk;
            streamTextEl.innerHTML = renderMarkdown(streamBuffer);
          }
          scrollToBottom();
          break;
        }
        case 'streamComplete': {
          if (streamStepsEl) streamStepsEl.remove();
          if (streamTextEl) {
            streamTextEl.style.display = 'block';
            streamTextEl.innerHTML = renderMarkdown(msg.fullText);
          }
          streamDiv = null;
          streamStepsEl = null;
          streamTextEl = null;
          streamBuffer = '';
          scrollToBottom();
          break;
        }
        case 'riskProfile':
          removeLoading();
          renderRiskProfile(msg.data);
          scrollToBottom();
          break;
        case 'agentResponse':
          removeLoading();
          renderAgentResponse(msg.data);
          scrollToBottom();
          break;
        case 'error':
          removeLoading();
          if (streamStepsEl) streamStepsEl.remove();
          if (streamTextEl) {
            streamTextEl.style.display = 'block';
            streamTextEl.style.color = 'var(--vscode-errorForeground)';
            streamTextEl.textContent = 'Error: ' + msg.message;
          } else {
            const errDiv = document.createElement('div');
            errDiv.className = 'agent-msg';
            errDiv.style.color = 'var(--vscode-errorForeground)';
            errDiv.textContent = 'Error: ' + msg.message;
            contentEl.appendChild(errDiv);
          }
          streamDiv = null;
          streamStepsEl = null;
          streamTextEl = null;
          scrollToBottom();
          break;
      }
    });

    function renderMarkdown(md) {
      let html = '';
      const lines = md.split('\\n');
      let inTable = false;
      let inCode = false;
      let inList = false;
      let tableIsHeader = true;

      for (let i = 0; i < lines.length; i++) {
        let line = lines[i];

        if (line.startsWith('\`\`\`')) {
          if (inCode) { html += '</code></pre>'; inCode = false; }
          else { inCode = true; html += '<pre><code>'; }
          continue;
        }
        if (inCode) { html += escapeHtml(line) + '\\n'; continue; }

        if (inList && !line.match(/^[-*] /) && !line.match(/^\\d+\\. /)) {
          html += '</ul>'; inList = false;
        }

        if (line.match(/^\\|.*\\|\\s*$/)) {
          if (!inTable) { inTable = true; tableIsHeader = true; html += '<table>'; }
          if (line.match(/^\\|[\\s\\-:|]+\\|\\s*$/)) { tableIsHeader = false; continue; }
          const cells = line.split('|').slice(1, -1);
          const tag = tableIsHeader ? 'th' : 'td';
          html += '<tr>' + cells.map(c => '<' + tag + '>' + inline(c.trim()) + '</' + tag + '>').join('') + '</tr>';
          continue;
        } else if (inTable) { html += '</table>'; inTable = false; }

        if (line.startsWith('#### ')) { html += '<h4>' + inline(line.slice(5)) + '</h4>'; continue; }
        if (line.startsWith('### ')) { html += '<h4>' + inline(line.slice(4)) + '</h4>'; continue; }
        if (line.startsWith('## ')) { html += '<h3>' + inline(line.slice(3)) + '</h3>'; continue; }
        if (line.startsWith('# ')) { html += '<h2>' + inline(line.slice(2)) + '</h2>'; continue; }

        if (line.match(/^[-*] /)) {
          if (!inList) { html += '<ul>'; inList = true; }
          html += '<li>' + inline(line.slice(2)) + '</li>';
          continue;
        }
        if (line.match(/^\\d+\\. /)) {
          if (!inList) { html += '<ul>'; inList = true; }
          html += '<li>' + inline(line.replace(/^\\d+\\.\\s*/, '')) + '</li>';
          continue;
        }

        if (line.match(/^---+$/)) { html += '<hr>'; continue; }
        if (line.trim() === '') { html += '<br>'; continue; }
        html += '<p>' + inline(line) + '</p>';
      }

      if (inTable) html += '</table>';
      if (inList) html += '</ul>';
      if (inCode) html += '</code></pre>';
      return html;
    }

    function inline(text) {
      text = escapeHtml(text);
      text = text.replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>');
      text = text.replace(/\\*(.+?)\\*/g, '<em>$1</em>');
      text = text.replace(/\`([^\`]+)\`/g, '<code>$1</code>');
      return text;
    }

    function renderRiskProfile(data) {
      if (!hasContent) { contentEl.innerHTML = ''; hasContent = true; }
      const p = data.profiles[0];
      if (!p) return;
      const statusClass = p.errorRatePct >= 5 ? 'critical' : p.errorRatePct >= 1 ? 'warning' : 'healthy';
      const statusText = p.errorRatePct >= 5 ? 'CRITICAL' : p.errorRatePct >= 1 ? 'WARNING' : 'HEALTHY';

      let html = '<div class="status"><span class="status-badge status-' + statusClass + '">' + statusText + '</span> ' + data.functionName + '</div>';
      html += '<div class="metric-grid">';
      html += metricCard('Calls', p.totalCalls.toLocaleString());
      html += metricCard('Error Rate', p.errorRatePct + '%');
      html += metricCard('Avg Latency', p.avgLatencyMs + 'ms');
      html += metricCard('P99 Latency', p.p99LatencyMs + 'ms');
      html += '</div>';

      if (p.version) {
        html += '<div class="content"><strong>Latest Deploy</strong>\\nv' + p.version + ' by ' + (p.deployedBy || '?') + '\\n' + (p.changeSummary || '') + '</div>';
      }

      const seen = {};
      const incidents = data.profiles.filter(pr => {
        if (!pr.incidentId || seen[pr.incidentId]) return false;
        seen[pr.incidentId] = true;
        return true;
      });
      if (incidents.length > 0) {
        html += '<div class="content"><strong>Incidents</strong>';
        incidents.forEach(inc => {
          html += '\\n' + inc.severity + ' ' + inc.incidentId + ' (' + inc.durationMinutes + 'min)\\n' + (inc.incidentTitle || '') + '\\n' + (inc.rootCause || '');
        });
        html += '</div>';
      }

      const wrapper = document.createElement('div');
      wrapper.innerHTML = html;
      contentEl.appendChild(wrapper);
    }

    function renderAgentResponse(data) {
      if (!hasContent) { contentEl.innerHTML = ''; hasContent = true; }
      const div = document.createElement('div');
      div.className = 'agent-msg';
      if (data.service) {
        const svc = document.createElement('div');
        svc.className = 'status';
        svc.innerHTML = '<strong>' + escapeHtml(data.service) + '</strong>';
        div.appendChild(svc);
      }
      const text = document.createElement('div');
      text.innerHTML = renderMarkdown(data.response);
      div.appendChild(text);
      contentEl.appendChild(div);
    }

    function metricCard(label, value) {
      return '<div class="metric-card"><div class="metric-label">' + label + '</div><div class="metric-value">' + value + '</div></div>';
    }

    function escapeHtml(str) {
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }
  </script>
</body>
</html>`;
  }
}
