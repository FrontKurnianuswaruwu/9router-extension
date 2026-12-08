import * as vscode from 'vscode';
import { ExtensionSettings } from './types';

/**
 * Reads the current 9Router extension settings from VS Code workspace configuration.
 */
export function getSettings(): ExtensionSettings {
  const cfg = vscode.workspace.getConfiguration('nineRouter');
  const rawBaseUrl = cfg.get<string>('baseUrl', 'http://localhost:20128/v1').trim();
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');

  return {
    baseUrl,
    apiKey: cfg.get<string>('apiKey', '9router').trim() || '9router',
    defaultModel: cfg.get<string>('defaultModel', '').trim(),
    temperature: cfg.get<number>('temperature', 0.2),
    maxToolIterations: cfg.get<number>('maxToolIterations', 20),
    autoApproveReadOnly: cfg.get<boolean>('autoApproveReadOnly', true),
    autoApproveEdits: cfg.get<boolean>('autoApproveEdits', false),
    autoApproveCommands: cfg.get<boolean>('autoApproveCommands', false),
    stripEmojis: cfg.get<boolean>('stripEmojis', true),
    systemPromptExtra: cfg.get<string>('systemPromptExtra', '').trim(),
  };
}
