import * as vscode from 'vscode';
import { loadConfig } from './config';
import { AgentClient } from './client/agentClient';
import { MetricsCache } from './cache/metricsCache';
import { ProductionCodeLensProvider } from './providers/codeLens';
import { ProductionHoverProvider } from './providers/hover';
import { ProductionDiagnosticsProvider } from './providers/diagnostics';
import { SidebarProvider } from './providers/sidebar';

let diagnosticsProvider: ProductionDiagnosticsProvider | undefined;

export function activate(context: vscode.ExtensionContext) {
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!workspaceRoot) return;

  const config = loadConfig(workspaceRoot);
  if (!config) {
    vscode.window.showInformationMessage('Elastic Lens: No .elastic-lens.json found in workspace root.');
    return;
  }

  const client = new AgentClient(config.kibana.url, config.kibana.apiKey, config.agentId);
  const cache = new MetricsCache(config.refreshIntervalSeconds);

  // CodeLens provider
  const codeLensProvider = new ProductionCodeLensProvider(client, cache, config);
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file', language: 'typescript' },
      codeLensProvider
    )
  );
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file', language: 'javascript' },
      codeLensProvider
    )
  );

  // Hover provider
  const hoverProvider = new ProductionHoverProvider(client, cache, config);
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(
      { scheme: 'file', language: 'typescript' },
      hoverProvider
    )
  );
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(
      { scheme: 'file', language: 'javascript' },
      hoverProvider
    )
  );

  // Diagnostics provider
  diagnosticsProvider = new ProductionDiagnosticsProvider(client, cache, config);
  context.subscriptions.push(diagnosticsProvider);

  // Update diagnostics on active editor change and document save
  if (vscode.window.activeTextEditor) {
    diagnosticsProvider.updateDiagnostics(vscode.window.activeTextEditor.document);
  }
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(editor => {
      if (editor) {
        diagnosticsProvider?.updateDiagnostics(editor.document);
      }
    })
  );
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(doc => {
      diagnosticsProvider?.updateDiagnostics(doc);
    })
  );

  // Sidebar provider
  const sidebarProvider = new SidebarProvider(client, config, context.extensionUri);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('elastic-lens.sidebar', sidebarProvider)
  );

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('elastic-lens.showDetails', (service: string, functionName: string) => {
      sidebarProvider.showFunctionDetails(service, functionName);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('elastic-lens.refresh', () => {
      codeLensProvider.refresh();
      if (vscode.window.activeTextEditor) {
        diagnosticsProvider?.updateDiagnostics(vscode.window.activeTextEditor.document);
      }
      vscode.window.showInformationMessage('Elastic Lens: Metrics refreshed');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('elastic-lens.askAgent', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;

      const question = await vscode.window.showInputBox({
        prompt: 'Ask Elastic Lens about production...',
        placeHolder: 'e.g., Is it safe to refactor this function?',
      });

      if (question) {
        vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Elastic Lens' },
          async () => {
            try {
              const response = await client.converse(question);
              const doc = await vscode.workspace.openTextDocument({
                content: response.response?.message ?? '',
                language: 'markdown',
              });
              await vscode.window.showTextDocument(doc, { preview: true, viewColumn: vscode.ViewColumn.Beside });
            } catch (err: any) {
              vscode.window.showErrorMessage(`Elastic Lens: ${err.message}`);
            }
          }
        );
      }
    })
  );

  // Status bar
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.text = '$(telescope) Elastic Lens';
  statusBar.tooltip = 'Elastic Lens — Production-aware coding';
  statusBar.command = 'elastic-lens.refresh';
  statusBar.show();
  context.subscriptions.push(statusBar);

  // Auto-refresh timer
  const refreshInterval = setInterval(() => {
    codeLensProvider.refresh();
  }, config.refreshIntervalSeconds * 1000);
  context.subscriptions.push({ dispose: () => clearInterval(refreshInterval) });

  vscode.window.showInformationMessage('Elastic Lens activated — production metrics loaded');
}

export function deactivate() {}
