export type AgentMode = 'plan' | 'agent' | 'ask';

export interface ModelInfo {
  id: string;
  object?: string;
  owned_by?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ChatContentPart[] | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

export interface ExtensionSettings {
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  temperature: number;
  maxToolIterations: number;
  autoApproveReadOnly: boolean;
  autoApproveEdits: boolean;
  autoApproveCommands: boolean;
  stripEmojis: boolean;
  systemPromptExtra: string;
}

export interface ImageAttachment {
  id: string;
  name: string;
  dataUrl: string;
}

export interface ContextAttachment {
  type: 'file' | 'folder' | 'selection' | 'problems' | 'workspace';
  label: string;
  content: string;
}

export interface MentionCandidate {
  kind: 'builtin' | 'folder' | 'file';
  id: string;
  label: string;
  detail: string;
  relPath?: string;
}

export interface FileSnapshot {
  id: string;
  toolCallId: string;
  turnId: string;
  filePath: string;
  existedBefore: boolean;
  before: string;
  after: string;
  reverted?: boolean;
}

export interface ToolExecutionResult {
  success: boolean;
  output: string;
  diffPreview?: {
    filePath: string;
    existedBefore: boolean;
    before: string;
    after: string;
  };
}

export interface PendingApproval {
  id: string;
  toolName: string;
  summary: string;
  details: string;
  isCommand: boolean;
}

export interface StoredToolItem {
  toolCallId: string;
  name: string;
  summary: string;
  status: 'running' | 'done' | 'error' | 'rejected';
  output?: string;
}

export interface StoredUiTurn {
  turnId: string;
  userText: string;
  mode: AgentMode;
  assistantTexts: string[];
  tools: StoredToolItem[];
  error?: string;
  timestamp: number;
  durationMs?: number;
}

export interface StoredSession {
  id: string;
  title: string;
  mode: AgentMode;
  model: string;
  updatedAt: number;
  llmHistory: ChatMessage[];
  uiTurns: StoredUiTurn[];
}

export interface SessionSummary {
  id: string;
  title: string;
  mode: AgentMode;
  model: string;
  updatedAt: number;
  turnCount: number;
}
