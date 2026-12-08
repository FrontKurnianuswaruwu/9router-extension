import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { AgentRunner } from '../agent/agentRunner';
import { NineRouterClient } from '../client/nineRouterClient';
import { getSettings } from '../config';
import {
  collectContextAttachment,
  collectPathAttachment,
  searchWorkspaceMentions,
} from '../context/contextCollector';
import {
  buildSessionTitle,
  toSessionSummaries,
  upsertStoredSession,
} from '../storage/sessionStore';
import { openSnapshotDiff, resolveSafeWorkspacePath, revertFileSnapshot } from '../tools/workspaceTools';
import { parseFileLinkTarget } from '../utils/fileLinkParser';
import {
  AgentMode,
  ContextAttachment,
  FileSnapshot,
  ImageAttachment,
  ModelInfo,
  StoredSession,
  StoredUiTurn,
} from '../types';
import { getChatHtml } from './chatHtml';

const SESSIONS_STATE_KEY = 'nineRouter.chatSessions.v1';
const ACTIVE_SESSION_KEY = 'nineRouter.activeSessionId.v1';

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'nineRouter.chatView';

  private view: vscode.WebviewView | undefined;
  private models: ModelInfo[] = [];
  private selectedModel = '';
  private currentMode: AgentMode = 'agent';
  private readonly pendingApprovals = new Map<string, (approved: boolean) => void>();
  private readonly snapshots: FileSnapshot[] = [];

  private activeSessionId: string = `sess_${Date.now()}`;
  private currentUiTurns: StoredUiTurn[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly client: NineRouterClient,
    private readonly runner: AgentRunner,
    private readonly onStatusChange: (connected: boolean, model: string) => void
  ) {
    this.selectedModel =
      this.context.globalState.get<string>('nineRouter.selectedModel', '') ||
      getSettings().defaultModel;

    // Load last active session in memory if available
    const saved = this.getStoredSessions();
    const lastId = this.context.workspaceState.get<string>(ACTIVE_SESSION_KEY, '');
    const match = saved.find((s) => s.id === lastId) || saved[0];
    if (match) {
      this.activeSessionId = match.id;
      this.currentMode = match.mode || 'agent';
      this.currentUiTurns = match.uiTurns.map((t) => ({ ...t }));
      this.runner.loadHistory(match.llmHistory);
    }
  }

  private getStoredSessions(): StoredSession[] {
    return this.context.workspaceState.get<StoredSession[]>(SESSIONS_STATE_KEY, []);
  }

  private async persistCurrentSession(): Promise<void> {
    if (this.currentUiTurns.length === 0) {
      return;
    }
    const existing = this.getStoredSessions();
    const prev = existing.find((s) => s.id === this.activeSessionId);
    const title = prev?.title || buildSessionTitle(this.currentUiTurns[0]?.userText ?? '');

    const session: StoredSession = {
      id: this.activeSessionId,
      title,
      mode: this.currentMode,
      model: this.selectedModel,
      updatedAt: Date.now(),
      llmHistory: this.runner.getHistory(),
      uiTurns: this.currentUiTurns,
    };

    const updated = upsertStoredSession(existing, session);
    await this.context.workspaceState.update(SESSIONS_STATE_KEY, updated);
    await this.context.workspaceState.update(ACTIVE_SESSION_KEY, this.activeSessionId);
    this.postSessionsList(updated);
  }

  private postSessionsList(sessions?: StoredSession[]): void {
    const list = sessions ?? this.getStoredSessions();
    this.post({
      type: 'sessionsList',
      activeSessionId: this.activeSessionId,
      sessions: toSessionSummaries(list),
    });
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
    };
    webviewView.webview.html = getChatHtml(webviewView.webview, this.context.extensionUri);

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      switch (msg.type) {
        case 'ready':
          this.post({ type: 'settings', settings: getSettings() });
          this.postSessionsList();
          if (this.currentUiTurns.length > 0) {
            this.post({
              type: 'restoreSession',
              sessionId: this.activeSessionId,
              mode: this.currentMode,
              turns: this.currentUiTurns,
            });
          }
          await this.refreshModels();
          break;

        case 'refreshModels':
          await this.refreshModels();
          break;

        case 'getSettings':
          this.post({ type: 'settings', settings: getSettings() });
          break;

        case 'saveSettings': {
          const cfg = vscode.workspace.getConfiguration('nineRouter');
          const next = msg.settings as Record<string, unknown> | undefined;
          if (next) {
            if (typeof next.baseUrl === 'string' && next.baseUrl.trim()) {
              await cfg.update('baseUrl', next.baseUrl.trim(), vscode.ConfigurationTarget.Global);
            }
            if (typeof next.apiKey === 'string') {
              await cfg.update('apiKey', next.apiKey.trim() || '9router', vscode.ConfigurationTarget.Global);
            }
            if (typeof next.autoApproveReadOnly === 'boolean') {
              await cfg.update('autoApproveReadOnly', next.autoApproveReadOnly, vscode.ConfigurationTarget.Global);
            }
            if (typeof next.autoApproveEdits === 'boolean') {
              await cfg.update('autoApproveEdits', next.autoApproveEdits, vscode.ConfigurationTarget.Global);
            }
            if (typeof next.autoApproveCommands === 'boolean') {
              await cfg.update('autoApproveCommands', next.autoApproveCommands, vscode.ConfigurationTarget.Global);
            }
          }
          await this.refreshModels();
          vscode.window.setStatusBarMessage('9Router settings saved', 2500);
          break;
        }

        case 'listSessions':
          this.postSessionsList();
          break;

        case 'loadSession': {
          const targetId = String(msg.sessionId ?? '');
          await this.persistCurrentSession();
          const sessions = this.getStoredSessions();
          const found = sessions.find((s) => s.id === targetId);
          if (!found) {
            break;
          }
          this.rejectAllApprovals();
          this.activeSessionId = found.id;
          this.currentMode = found.mode || 'agent';
          this.currentUiTurns = found.uiTurns.map((t) => ({ ...t }));
          this.snapshots.length = 0;
          this.runner.loadHistory(found.llmHistory);
          await this.context.workspaceState.update(ACTIVE_SESSION_KEY, this.activeSessionId);
          this.post({
            type: 'restoreSession',
            sessionId: found.id,
            mode: this.currentMode,
            turns: this.currentUiTurns,
          });
          this.postSessionsList(sessions);
          break;
        }

        case 'deleteSession': {
          const targetId = String(msg.sessionId ?? '');
          const remaining = this.getStoredSessions().filter((s) => s.id !== targetId);
          await this.context.workspaceState.update(SESSIONS_STATE_KEY, remaining);
          if (targetId === this.activeSessionId) {
            this.rejectAllApprovals();
            this.runner.reset();
            this.snapshots.length = 0;
            this.currentUiTurns = [];
            this.activeSessionId = `sess_${Date.now()}`;
            await this.context.workspaceState.update(ACTIVE_SESSION_KEY, this.activeSessionId);
            this.post({ type: 'chatCleared' });
          }
          this.postSessionsList(remaining);
          break;
        }

        case 'selectModel':
          this.selectedModel = String(msg.model ?? '');
          await this.context.globalState.update('nineRouter.selectedModel', this.selectedModel);
          this.onStatusChange(this.models.length > 0, this.selectedModel);
          break;

        case 'setMode':
          this.currentMode = (msg.mode as AgentMode) ?? 'agent';
          break;

        case 'newChat':
          await this.newChat();
          break;

        case 'stop':
          this.rejectAllApprovals();
          this.runner.abort();
          this.post({ type: 'turnFinished' });
          break;

        case 'openSettings':
          await vscode.commands.executeCommand('workbench.action.openSettings', 'nineRouter');
          break;

        case 'collectContext': {
          const att = await collectContextAttachment(msg.kind);
          if (!att) {
            vscode.window.showInformationMessage(`No ${msg.kind} context available right now.`);
          } else {
            this.post({ type: 'contextCollected', attachment: att, insertInline: true });
          }
          break;
        }

        case 'pickImage': {
          const uris = await vscode.window.showOpenDialog({
            canSelectMany: true,
            openLabel: 'Attach Image',
            filters: { Images: ['png', 'jpg', 'jpeg', 'webp', 'gif'] },
          });
          if (!uris || uris.length === 0) {
            break;
          }
          for (const uri of uris) {
            try {
              const buf = await fs.readFile(uri.fsPath);
              const ext = path.extname(uri.fsPath).toLowerCase().replace(/^\./, '');
              const mime = ext === 'jpg' ? 'jpeg' : ext || 'png';
              const dataUrl = `data:image/${mime};base64,${buf.toString('base64')}`;
              const image: ImageAttachment = {
                id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: path.basename(uri.fsPath),
                dataUrl,
              };
              this.post({ type: 'imageAdded', image });
            } catch {
              vscode.window.showWarningMessage(`Failed to read image: ${path.basename(uri.fsPath)}`);
            }
          }
          break;
        }

        case 'searchMentions': {
          const query = String(msg.query ?? '');
          const items = await searchWorkspaceMentions(query);
          this.post({ type: 'mentionResults', query, items });
          break;
        }

        case 'selectMention': {
          const item = msg.item as { kind?: string; id?: string; relPath?: string } | undefined;
          if (!item) {
            break;
          }
          let att = null;
          if (item.kind === 'builtin' && item.id) {
            att = await collectContextAttachment(
              item.id as 'file' | 'selection' | 'problems' | 'workspace'
            );
          } else if ((item.kind === 'file' || item.kind === 'folder') && item.relPath) {
            att = await collectPathAttachment(item.kind, item.relPath);
          }

          if (!att) {
            vscode.window.showInformationMessage('Unable to attach selected context.');
          } else {
            this.post({
              type: 'contextCollected',
              attachment: att,
              insertInline: Boolean(msg.insertInline),
              replaceRange: msg.replaceRange,
            });
          }
          break;
        }

        case 'copyCode':
        case 'copyText':
          await vscode.env.clipboard.writeText(String(msg.code ?? msg.text ?? ''));
          vscode.window.setStatusBarMessage('Copied to clipboard', 2000);
          break;

        case 'openFile': {
          const rawPath = String(msg.path ?? '').trim();
          if (!rawPath) {
            break;
          }
          const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
          if (!root) {
            break;
          }
          try {
            const parsed = parseFileLinkTarget(
              rawPath,
              typeof msg.line === 'number' ? msg.line : undefined
            );
            const resolved = resolveSafeWorkspacePath(root, parsed.filePath);
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(resolved));
            const editor = await vscode.window.showTextDocument(doc, { preview: false });
            if (parsed.line && parsed.line > 0) {
              const targetLine = Math.min(doc.lineCount - 1, Math.max(0, parsed.line - 1));
              const pos = new vscode.Position(targetLine, 0);
              editor.selection = new vscode.Selection(pos, pos);
              editor.revealRange(
                new vscode.Range(pos, pos),
                vscode.TextEditorRevealType.InCenter
              );
            }
          } catch {
            vscode.window.showWarningMessage(`File not found in workspace: ${rawPath}`);
          }
          break;
        }

        case 'cancelCommand': {
          const toolCallId = String(msg.toolCallId ?? '');
          if (toolCallId) {
            this.runner.cancelToolCommand(toolCallId);
          }
          break;
        }

        case 'insertCode': {
          const editor = vscode.window.activeTextEditor;
          if (!editor) {
            vscode.window.showWarningMessage('Open a file in the editor to insert code.');
            return;
          }
          await editor.edit((eb) => {
            eb.replace(editor.selection, String(msg.code ?? ''));
          });
          break;
        }

        case 'openDiff': {
          const snap = this.snapshots.find((s) => s.id === String(msg.snapshotId ?? ''));
          if (snap) {
            await openSnapshotDiff(snap);
          }
          break;
        }

        case 'revertSnapshot': {
          const snap = this.snapshots.find((s) => s.id === String(msg.snapshotId ?? ''));
          if (!snap || snap.reverted) {
            break;
          }
          try {
            const info = await revertFileSnapshot(snap);
            snap.reverted = true;
            vscode.window.setStatusBarMessage(info, 3000);
            this.post({ type: 'snapshotReverted', snapshotId: snap.id, info });
          } catch (err) {
            vscode.window.showErrorMessage(
              `Revert failed: ${err instanceof Error ? err.message : String(err)}`
            );
          }
          break;
        }

        case 'revertTurn': {
          const turnId = String(msg.turnId ?? '');
          if (!turnId) {
            break;
          }
          this.rejectAllApprovals();
          const revertedTurnIds = this.runner.revertToTurn(turnId);
          const turnSet = new Set(revertedTurnIds.length > 0 ? revertedTurnIds : [turnId]);

          const turnIdx = this.currentUiTurns.findIndex((t) => t.turnId === turnId);
          if (turnIdx !== -1) {
            this.currentUiTurns = this.currentUiTurns.slice(0, turnIdx);
          }

          let revertedFiles = 0;
          for (let i = this.snapshots.length - 1; i >= 0; i--) {
            const snap = this.snapshots[i];
            if (turnSet.has(snap.turnId) && !snap.reverted) {
              try {
                await revertFileSnapshot(snap);
                snap.reverted = true;
                revertedFiles++;
              } catch {
                // Best effort revert
              }
            }
          }

          await this.persistCurrentSession();

          if (revertedFiles > 0) {
            vscode.window.setStatusBarMessage(
              `Reverted turn and restored ${revertedFiles} file(s)`,
              3000
            );
          } else {
            vscode.window.setStatusBarMessage('Reverted conversation turn', 2000);
          }

          this.post({
            type: 'turnReverted',
            turnId,
            revertedFiles,
            restorePrompt: Boolean(msg.restorePrompt),
          });
          break;
        }

        case 'approvalResponse': {
          const resolver = this.pendingApprovals.get(String(msg.id));
          if (resolver) {
            this.pendingApprovals.delete(String(msg.id));
            resolver(Boolean(msg.approved));
          }
          break;
        }

        case 'sendPrompt':
          await this.executeTurn(
            String(msg.turnId ?? `turn_${Date.now()}`),
            String(msg.text ?? ''),
            (msg.mode as AgentMode) || this.currentMode,
            String(msg.model ?? this.selectedModel),
            Array.isArray(msg.attachments) ? (msg.attachments as ContextAttachment[]) : [],
            Array.isArray(msg.images) ? (msg.images as ImageAttachment[]) : []
          );
          break;
      }
    });
  }

  public async refreshModels(): Promise<void> {
    const settings = getSettings();
    this.client.updateConfig(settings.baseUrl, settings.apiKey);

    try {
      this.models = await this.client.listModels();
      if (!this.selectedModel || !this.models.some((m) => m.id === this.selectedModel)) {
        this.selectedModel =
          (settings.defaultModel && this.models.some((m) => m.id === settings.defaultModel)
            ? settings.defaultModel
            : this.models[0]?.id) ?? '';
      }
      this.onStatusChange(true, this.selectedModel);
      this.post({
        type: 'models',
        connected: true,
        models: this.models,
        selectedModel: this.selectedModel,
      });
    } catch (err) {
      this.models = [];
      this.onStatusChange(false, this.selectedModel);
      this.post({
        type: 'models',
        connected: false,
        models: [],
        selectedModel: this.selectedModel,
        error: err instanceof Error ? err.message : 'Connection failed',
      });
    }
  }

  public async newChat(): Promise<void> {
    await this.persistCurrentSession();
    this.rejectAllApprovals();
    this.runner.reset();
    this.snapshots.length = 0;
    this.currentUiTurns = [];
    this.activeSessionId = `sess_${Date.now()}`;
    await this.context.workspaceState.update(ACTIVE_SESSION_KEY, this.activeSessionId);
    this.post({ type: 'chatCleared' });
    this.postSessionsList();
  }

  public async runExternalPrompt(
    text: string,
    mode: AgentMode,
    attachments: ContextAttachment[]
  ): Promise<void> {
    await vscode.commands.executeCommand('nineRouter.chatView.focus');
    if (this.models.length === 0) {
      await this.refreshModels();
    }
    const turnId = `turn_${Date.now()}`;
    this.post({ type: 'externalPrompt', turnId, text, mode, attachments });
    await this.executeTurn(turnId, text, mode, this.selectedModel, attachments);
  }

  private async executeTurn(
    turnId: string,
    text: string,
    mode: AgentMode,
    model: string,
    attachments: ContextAttachment[],
    images: ImageAttachment[] = []
  ): Promise<void> {
    if (!model) {
      await this.refreshModels();
      model = this.selectedModel;
    }

    const startedAt = Date.now();
    const uiTurn: StoredUiTurn = {
      turnId,
      userText: text,
      mode,
      assistantTexts: [],
      tools: [],
      timestamp: startedAt,
    };
    this.currentUiTurns.push(uiTurn);

    await this.runner.runTurn(
      { turnId, userText: text, mode, model, attachments, images },
      {
        onStreamStart: (messageId, activeMode, activeTurnId) => {
          this.post({ type: 'streamStart', messageId, mode: activeMode, turnId: activeTurnId });
        },
        onStreamToken: (messageId, token) => {
          this.post({ type: 'streamToken', messageId, token });
        },
        onStreamEnd: (messageId, fullText, activeMode) => {
          if (fullText && fullText.trim()) {
            uiTurn.assistantTexts.push(fullText);
          }
          this.post({ type: 'streamEnd', messageId, fullText, mode: activeMode });
        },
        onStreamError: (messageId, reason) => {
          this.post({ type: 'streamError', messageId, reason });
        },
        onFileSnapshot: (snapshot) => {
          this.snapshots.push(snapshot);
        },
        onToolUpdate: (toolCallId, name, summary, status, output, activeTurnId, snapshotId) => {
          const existingTool = uiTurn.tools.find((t) => t.toolCallId === toolCallId);
          if (existingTool) {
            existingTool.summary = summary;
            existingTool.status = status;
            if (output !== undefined) {
              existingTool.output = output;
            }
          } else {
            uiTurn.tools.push({ toolCallId, name, summary, status, output });
          }

          this.post({
            type: 'toolUpdate',
            toolCallId,
            name,
            summary,
            status,
            output,
            turnId: activeTurnId,
            snapshotId,
          });
        },
        onRequestApproval: (approval) => {
          return new Promise<boolean>((resolve) => {
            this.pendingApprovals.set(approval.id, resolve);
            this.post({ type: 'requestApproval', approval });
          });
        },
        onError: (message, activeTurnId) => {
          uiTurn.error = message;
          this.post({ type: 'error', message, turnId: activeTurnId });
        },
      }
    );

    uiTurn.durationMs = Date.now() - startedAt;
    await this.persistCurrentSession();
    this.post({ type: 'turnFinished' });
  }

  private rejectAllApprovals(): void {
    for (const [, resolve] of this.pendingApprovals) {
      resolve(false);
    }
    this.pendingApprovals.clear();
  }

  private post(payload: unknown): void {
    this.view?.webview.postMessage(payload);
  }
}
