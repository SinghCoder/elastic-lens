import * as vscode from 'vscode';
import { ParsedFunction } from '../client/types';

export function parseFunctions(document: vscode.TextDocument): ParsedFunction[] {
  const functions: ParsedFunction[] = [];
  const text = document.getText();
  const lines = text.split('\n');

  // Match exported functions: export async function name(, export function name(, export const name =
  const patterns = [
    /^export\s+(?:async\s+)?function\s+(\w+)\s*\(/,
    /^export\s+const\s+(\w+)\s*=\s*(?:async\s*)?\(/,
    /^export\s+const\s+(\w+)\s*=\s*(?:async\s*)?\w*\s*=>\s*/,
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    for (const pattern of patterns) {
      const match = line.match(pattern);
      if (match) {
        const name = match[1];
        // Find the end of the function (simplified: look for the next export or EOF)
        let endLine = i;
        let braceCount = 0;
        let foundOpen = false;
        for (let j = i; j < lines.length; j++) {
          for (const ch of lines[j]) {
            if (ch === '{') { braceCount++; foundOpen = true; }
            if (ch === '}') { braceCount--; }
          }
          if (foundOpen && braceCount <= 0) {
            endLine = j;
            break;
          }
        }

        functions.push({
          name,
          range: {
            startLine: i,
            startChar: 0,
            endLine: endLine,
            endChar: lines[endLine]?.length ?? 0,
          },
          isExported: true,
        });
        break;
      }
    }
  }

  return functions;
}
