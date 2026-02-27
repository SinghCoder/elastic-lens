import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { LensConfig, ServiceMapping } from './client/types';

let cachedConfig: LensConfig | null = null;

export function loadConfig(workspaceRoot: string): LensConfig | null {
  const configPath = path.join(workspaceRoot, '.elastic-lens.json');
  if (!fs.existsSync(configPath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    cachedConfig = JSON.parse(raw) as LensConfig;

    // Allow env var overrides for credentials (so .elastic-lens.json can be checked in without secrets)
    if (process.env.KIBANA_URL) {
      cachedConfig.kibana.url = process.env.KIBANA_URL;
    }
    if (process.env.API_KEY) {
      cachedConfig.kibana.apiKey = process.env.API_KEY;
    }

    return cachedConfig;
  } catch (err) {
    vscode.window.showErrorMessage(`Elastic Lens: Failed to parse .elastic-lens.json: ${err}`);
    return null;
  }
}

export function getConfig(): LensConfig | null {
  return cachedConfig;
}

export function getServiceForFile(config: LensConfig, filePath: string): { service: string; functionNames: string[] } | null {
  const relativePath = vscode.workspace.asRelativePath(filePath);

  for (const [pattern, mapping] of Object.entries(config.serviceMappings)) {
    if (matchGlob(relativePath, pattern)) {
      return {
        service: mapping.service,
        functionNames: Object.keys(mapping.functions),
      };
    }
  }

  return null;
}

function matchGlob(filePath: string, pattern: string): boolean {
  // Simple glob matching for src/checkout/** style patterns
  const prefix = pattern.replace('/**', '');
  return filePath.startsWith(prefix);
}
