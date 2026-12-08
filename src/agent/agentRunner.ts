import * as vscode from 'vscode';
import { NineRouterClient } from '../client/nineRouterClient';
import { getSettings } from '../config';
import {
  executeWorkspaceTool,
  getToolsForMode,
  isCommandTool,
  isReadOnlyTool,
  summarizeToolCall,
} from '../tools/workspaceTools';
import {
  AgentMode,
  ChatContentPart,
  ChatMessage,
  ContextAttachment,
  FileSnapshot,
  ImageAttachment,
  PendingApproval,
  ToolCall,
} from '../types';

export interface AgentRunnerEvents {
  onStreamStart: (messageId: string, mode: AgentMode, turnId: string) => void;
  onStreamToken: (messageId: string, token: string) => void;
  onStreamEnd: (messageId: string, fullText: string, mode: AgentMode) => void;
  onStreamError: (messageId: string, reason: string) => void;
  onToolUpdate: (
    toolCallId: string,
    name: string,
    summary: string,
    status: 'running' | 'done' | 'error' | 'rejected',
    output?: string,
    turnId?: string,
    snapshotId?: string
  ) => void;
  onFileSnapshot: (snapshot: FileSnapshot) => void;
  onRequestApproval: (approval: PendingApproval) => Promise<boolean>;
  onError: (message: string, turnId: string) => void;
}

export function buildSystemPrompt(mode: AgentMode, workspaceName: string, extraPrompt: string): string {
  const base = [
    `You are 9Router AI Agent, an expert software engineering assistant inside Antigravity / VS Code.`,
    `Workspace: "${workspaceName}".`,
    `Always respond in the same language as the user (e.g. Indonesian or English).`,
    `Be concise, accurate, and reference exact file paths and symbol names you observed.`,
    `Use a clean, direct, professional engineering tone. Do NOT use emojis in responses unless the user explicitly asks for them. Format answers cleanly using plain Markdown (headings, bold, lists, and code blocks).`,
  ];

  if (mode === 'plan') {
    base.push(
      `MODE: PLAN MODE (Read-Only).`,
      `You MUST NOT modify any files or run shell commands.`,
      `Use read-only tools (list_directory, list_files, search_files, read_file, get_diagnostics) to inspect the codebase first.`,
      `Then produce a clear, actionable Implementation Plan in Markdown with:`,
      `1. **Summary / Goal**`,
      `2. **Files to Create or Modify**`,
      `3. **Step-by-Step Implementation**`,
      `4. **Verification / Testing Steps**`
    );
  } else if (mode === 'agent') {
    base.push(
      `MODE: AGENT MODE (Autonomous Execution).`,
      `You have full workspace tools: read_file, list_directory, list_files, search_files, get_diagnostics, write_file, edit_file, run_command.`,
      `search_files searches the entire workspace recursively across all projects/subdirectories automatically. Always search thoroughly with search_files or list_directory before claiming something does not exist.`,
      `Inspect relevant files before editing. Make clean, minimal, well-tested changes and verify with diagnostics or tests when appropriate.`
    );
  } else {
    base.push(
      `MODE: ASK MODE (Q&A).`,
      `Answer the user's question directly based on the provided context and conversation.`
    );
  }

  if (extraPrompt) {
    base.push(`Custom User Instructions:\n${extraPrompt}`);
  }

  base.push(
    `STRICT STYLE RULE: Never output emojis, icons, or pictographs in headings, bullet points, or prose. Use plain Markdown text only.`
  );

  return base.join('\n\n');
}

/**
 * Orchestrates multi-turn chat, streaming, autonomous tool loops, and turn checkpoints.
 */
export class AgentRunner {
  private history: ChatMessage[] = [];
  private readonly turnCheckpoints = new Map<string, number>();
  private readonly turnOrder: string[] = [];
  private readonly runningCommandAborts = new Map<string, AbortController>();
  private abortController: AbortController | null = null;
  private running = false;

  constructor(private readonly client: NineRouterClient) {}

  public isRunning(): boolean {
    return this.running;
  }

  public reset(): void {
    this.abort();
    this.history = [];
    this.turnCheckpoints.clear();
    this.turnOrder.length = 0;
  }

  public loadHistory(messages: ChatMessage[]): void {
    this.abort();
    this.history = messages.map((m) => ({ ...m }));
    this.turnCheckpoints.clear();
    this.turnOrder.length = 0;
  }

  public abort(): void {
    for (const [, ctrl] of this.runningCommandAborts) {
      ctrl.abort();
    }
    this.runningCommandAborts.clear();
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.running = false;
  }

  public cancelToolCommand(toolCallId: string): void {
    const ctrl = this.runningCommandAborts.get(toolCallId);
    if (ctrl) {
      ctrl.abort();
      this.runningCommandAborts.delete(toolCallId);
    }
  }

  /**
   * Reverts conversation history back to before `turnId` and returns all reverted turnIds (newest first).
   */
  public revertToTurn(turnId: string): string[] {
    this.abort();
    const idx = this.turnOrder.indexOf(turnId);
    if (idx === -1) {
      return [];
    }
    const checkpoint = this.turnCheckpoints.get(turnId);
    if (checkpoint !== undefined) {
      this.history = this.history.slice(0, checkpoint);
    }
    const removedTurns = this.turnOrder.splice(idx);
    for (const id of removedTurns) {
      this.turnCheckpoints.delete(id);
    }
    return removedTurns.reverse();
  }

  public getHistory(): ChatMessage[] {
    return this.history;
  }

  public async runTurn(
    params: {
      turnId: string;
      userText: string;
      mode: AgentMode;
      model: string;
      attachments?: ContextAttachment[];
      images?: ImageAttachment[];
    },
    events: AgentRunnerEvents
  ): Promise<void> {
    if (this.running) {
      events.onError('An agent turn is already running. Stop it first before sending a new message.', params.turnId);
      return;
    }

    if (!params.model) {
      events.onError('No model selected. Please check 9Router connection and select a model.', params.turnId);
      return;
    }

    this.running = true;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;

    const settings = getSettings();
    this.client.updateConfig(settings.baseUrl, settings.apiKey);

    const workspaceName = vscode.workspace.workspaceFolders?.[0]?.name ?? 'No Workspace';
    const systemMessage: ChatMessage = {
      role: 'system',
      content: buildSystemPrompt(params.mode, workspaceName, settings.systemPromptExtra),
    };

    const attachmentBlock =
      params.attachments && params.attachments.length > 0
        ? `\n\n--- Attached Context ---\n${params.attachments.map((a) => a.content).join('\n\n')}`
        : '';

    const checkpoint = this.history.length;
    this.turnCheckpoints.set(params.turnId, checkpoint);
    this.turnOrder.push(params.turnId);

    const combinedText = `${params.userText}${attachmentBlock}`;
    if (params.images && params.images.length > 0) {
      const parts: ChatContentPart[] = [{ type: 'text', text: combinedText }];
      for (const img of params.images) {
        parts.push({ type: 'image_url', image_url: { url: img.dataUrl } });
      }
      this.history.push({ role: 'user', content: parts });
    } else {
      this.history.push({ role: 'user', content: combinedText });
    }

    const tools = getToolsForMode(params.mode);
    const maxIterations = params.mode === 'ask' ? 1 : settings.maxToolIterations;
    let activeMsgId: string | null = null;

    try {
      for (let iter = 0; iter < maxIterations; iter++) {
        if (signal.aborted) {
          break;
        }

        activeMsgId = `msg_${Date.now()}_${iter}`;
        events.onStreamStart(activeMsgId, params.mode, params.turnId);

        const result = await this.client.streamChatCompletion(
          {
            model: params.model,
            messages: [systemMessage, ...this.history],
            tools,
            temperature: settings.temperature,
            signal,
          },
          {
            onToken: (token) => {
              if (activeMsgId) {
                events.onStreamToken(activeMsgId, token);
              }
            },
          }
        );

        events.onStreamEnd(activeMsgId, result.content, params.mode);
        activeMsgId = null;

        const assistantMsg: ChatMessage = {
          role: 'assistant',
          content: result.content || null,
        };
        if (result.toolCalls.length > 0) {
          assistantMsg.tool_calls = result.toolCalls;
        }
        this.history.push(assistantMsg);

        if (result.toolCalls.length === 0) {
          break;
        }

        for (const tc of result.toolCalls) {
          if (signal.aborted) {
            break;
          }
          const toolResult = await this.handleToolCall(tc, params.mode, params.turnId, settings, events);
          this.history.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: toolResult,
          });
        }
      }
    } catch (err) {
      const reason = signal.aborted
        ? 'Stopped by user'
        : err instanceof Error
        ? err.message
        : String(err);

      if (activeMsgId) {
        events.onStreamError(activeMsgId, reason);
        activeMsgId = null;
      }

      // If no assistant response was appended yet, keep history clean for retry
      if (this.history.length === checkpoint + 1) {
        this.history.pop();
        this.turnCheckpoints.delete(params.turnId);
        const orderIdx = this.turnOrder.lastIndexOf(params.turnId);
        if (orderIdx !== -1) {
          this.turnOrder.splice(orderIdx, 1);
        }
      }

      events.onError(
        signal.aborted ? 'Generation stopped by user.' : reason,
        params.turnId
      );
    } finally {
      this.running = false;
      this.abortController = null;
    }
  }

  private async handleToolCall(
    tc: ToolCall,
    mode: AgentMode,
    turnId: string,
    settings: ReturnType<typeof getSettings>,
    events: AgentRunnerEvents
  ): Promise<string> {
    const name = tc.function.name;
    const { summary, details } = summarizeToolCall(name, tc.function.arguments);

    if (mode === 'plan' && !isReadOnlyTool(name)) {
      const msg = `Blocked in Plan Mode: "${name}" is not allowed in read-only Plan Mode.`;
      events.onToolUpdate(tc.id, name, summary, 'rejected', msg, turnId);
      return msg;
    }

    const needsApproval = isReadOnlyTool(name)
      ? !settings.autoApproveReadOnly
      : isCommandTool(name)
      ? !settings.autoApproveCommands
      : !settings.autoApproveEdits;

    if (needsApproval) {
      const approved = await events.onRequestApproval({
        id: tc.id,
        toolName: name,
        summary,
        details,
        isCommand: isCommandTool(name),
      });
      if (!approved) {
        const msg = `User rejected tool call: ${summary}`;
        events.onToolUpdate(tc.id, name, summary, 'rejected', msg, turnId);
        return msg;
      }
    }

    events.onToolUpdate(tc.id, name, summary, 'running', isCommandTool(name) ? '(starting command...)' : undefined, turnId);

    const cmdController = new AbortController();
    const parentSignal = this.abortController?.signal;
    const onParentAbort = (): void => cmdController.abort();
    if (parentSignal) {
      if (parentSignal.aborted) {
        cmdController.abort();
      } else {
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }
    }
    if (isCommandTool(name)) {
      this.runningCommandAborts.set(tc.id, cmdController);
    }

    let res;
    try {
      res = await executeWorkspaceTool(name, tc.function.arguments, {
        signal: cmdController.signal,
        onOutput: isCommandTool(name)
          ? (liveOut) => {
              events.onToolUpdate(tc.id, name, summary, 'running', liveOut, turnId);
            }
          : undefined,
      });
    } finally {
      this.runningCommandAborts.delete(tc.id);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }

    let snapshotId: string | undefined;
    if (res.success && res.diffPreview) {
      snapshotId = `snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      events.onFileSnapshot({
        id: snapshotId,
        toolCallId: tc.id,
        turnId,
        filePath: res.diffPreview.filePath,
        existedBefore: res.diffPreview.existedBefore,
        before: res.diffPreview.before,
        after: res.diffPreview.after,
      });
    }

    events.onToolUpdate(
      tc.id,
      name,
      summary,
      res.success ? 'done' : 'error',
      res.output,
      turnId,
      snapshotId
    );
    return res.output;
  }
}
