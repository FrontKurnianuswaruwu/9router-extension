import * as vscode from 'vscode';
import { AgentRunner } from './agent/agentRunner';
import { NineRouterClient } from './client/nineRouterClient';
import { getSettings } from './config';
import { collectContextAttachment } from './context/contextCollector';
import { ChatViewProvider } from './webview/chatViewProvider';

export function activate(context: vscode.ExtensionContext): void {
  const settings = getSettings();
  const client = new NineRouterClient(settings.baseUrl, settings.apiKey);
  const runner = new AgentRunner(client);

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'nineRouter.openChat';
  statusBar.text = '$(sparkle) 9Router';
  statusBar.tooltip = 'Open 9Router AI Agent';
  statusBar.show();

  const updateStatusBar = (connected: boolean, model: string): void => {
    if (connected) {
      statusBar.text = `$(sparkle) 9Router${model ? `: ${model}` : ''}`;
      statusBar.backgroundColor = undefined;
    } else {
      statusBar.text = '$(warning) 9Router: Offline';
      statusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    }
  };

  const provider = new ChatViewProvider(context, client, runner, updateStatusBar);

  context.subscriptions.push(
    statusBar,
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('nineRouter.openChat', async () => {
      await vscode.commands.executeCommand('nineRouter.chatView.focus');
    }),
    vscode.commands.registerCommand('nineRouter.newChat', async () => {
      await provider.newChat();
    }),
    vscode.commands.registerCommand('nineRouter.refreshModels', async () => {
      await provider.refreshModels();
    }),
    vscode.commands.registerCommand('nineRouter.configure', async () => {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'nineRouter');
    }),
    vscode.commands.registerCommand('nineRouter.explainSelection', async () => {
      const sel = await collectContextAttachment('selection');
      if (!sel) {
        vscode.window.showInformationMessage('Select some code first to explain.');
        return;
      }
      await provider.runExternalPrompt('Explain the selected code clearly and concisely.', 'ask', [sel]);
    }),
    vscode.commands.registerCommand('nineRouter.refactorSelection', async () => {
      const sel = await collectContextAttachment('selection');
      if (!sel) {
        vscode.window.showInformationMessage('Select some code first to refactor.');
        return;
      }
      const instruction = await vscode.window.showInputBox({
        prompt: 'How should 9Router refactor or edit the selected code?',
        placeHolder: 'e.g., Optimize, add error handling, convert to async/await...',
      });
      if (!instruction) {
        return;
      }
      await provider.runExternalPrompt(
        `Refactor the selected code according to this instruction: ${instruction}`,
        'agent',
        [sel]
      );
    }),
    vscode.commands.registerCommand('nineRouter.fixDiagnostics', async () => {
      const file = await collectContextAttachment('file');
      const problems = await collectContextAttachment('problems');
      const attachments = [file, problems].filter((x): x is NonNullable<typeof x> => x !== null);
      await provider.runExternalPrompt(
        'Inspect the current errors/warnings and fix them cleanly.',
        'agent',
        attachments
      );
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('nineRouter')) {
        void provider.refreshModels();
      }
    })
  );

  void provider.refreshModels();
}

export function deactivate(): void {
  // Nothing to clean up
}
