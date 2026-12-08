import { ChatMessage, ModelInfo, ToolCall, ToolDefinition } from '../types';

export interface StreamCallbacks {
  onToken: (text: string) => void;
  onToolCalls?: (toolCalls: ToolCall[]) => void;
}

export interface ChatCompletionResult {
  content: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
}

interface RawSseDelta {
  content?: string | null;
  tool_calls?: Array<{
    index?: number;
    id?: string;
    type?: 'function';
    function?: {
      name?: string;
      arguments?: string;
    };
  }>;
}

/**
 * Accumulates streamed OpenAI SSE chunks into final assistant text and tool calls.
 */
export class SseStreamAccumulator {
  private content = '';
  private finishReason: string | null = null;
  private readonly toolCallsByIndex = new Map<number, ToolCall>();

  /**
   * Processes a single SSE `data:` JSON payload. Returns any new text token emitted.
   */
  public pushPayload(jsonPayload: string): string {
    const parsed = JSON.parse(jsonPayload) as {
      choices?: Array<{
        delta?: RawSseDelta;
        finish_reason?: string | null;
      }>;
    };

    const choice = parsed.choices?.[0];
    if (!choice) {
      return '';
    }

    if (choice.finish_reason) {
      this.finishReason = choice.finish_reason;
    }

    const delta = choice.delta;
    if (!delta) {
      return '';
    }

    let emitted = '';
    if (typeof delta.content === 'string' && delta.content.length > 0) {
      this.content += delta.content;
      emitted = delta.content;
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        const existing = this.toolCallsByIndex.get(idx) ?? {
          id: tc.id ?? `call_${idx}`,
          type: 'function' as const,
          function: { name: '', arguments: '' },
        };

        if (tc.id) {
          existing.id = tc.id;
        }
        if (tc.function?.name) {
          existing.function.name += tc.function.name;
        }
        if (tc.function?.arguments) {
          existing.function.arguments += tc.function.arguments;
        }
        this.toolCallsByIndex.set(idx, existing);
      }
    }

    return emitted;
  }

  public getResult(): ChatCompletionResult {
    const toolCalls = Array.from(this.toolCallsByIndex.entries())
      .sort(([a], [b]) => a - b)
      .map(([, call]) => call);

    return {
      content: this.content,
      toolCalls,
      finishReason: this.finishReason,
    };
  }
}

/**
 * OpenAI-compatible HTTP client targeting a 9Router gateway.
 */
export class NineRouterClient {
  constructor(
    private baseUrl: string,
    private apiKey: string
  ) {}

  public updateConfig(baseUrl: string, apiKey: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey || '9router';
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  /**
   * Fetches available models from 9Router `GET /models`.
   */
  public async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const effectiveSignal = signal ?? AbortSignal.timeout(6000);
    const res = await fetch(`${this.baseUrl}/models`, {
      method: 'GET',
      headers: this.headers(),
      signal: effectiveSignal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`9Router /models failed (${res.status}): ${body || res.statusText}`);
    }

    const data = (await res.json()) as { data?: ModelInfo[] } | ModelInfo[];
    if (Array.isArray(data)) {
      return data;
    }
    return Array.isArray(data.data) ? data.data : [];
  }

  /**
   * Sends a streaming chat completion request to 9Router `POST /chat/completions`.
   */
  public async streamChatCompletion(
    params: {
      model: string;
      messages: ChatMessage[];
      tools?: ToolDefinition[];
      temperature?: number;
      signal?: AbortSignal;
    },
    callbacks: StreamCallbacks
  ): Promise<ChatCompletionResult> {
    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.2,
      stream: true,
    };

    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools;
      body.tool_choice = 'auto';
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: params.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`9Router chat failed (${res.status}): ${errText || res.statusText}`);
    }

    if (!res.body) {
      throw new Error('9Router response body is empty');
    }

    const accumulator = new SseStreamAccumulator();
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) {
          continue;
        }
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') {
          continue;
        }
        try {
          const token = accumulator.pushPayload(payload);
          if (token) {
            callbacks.onToken(token);
          }
        } catch {
          // Ignore malformed keep-alive or partial SSE lines
        }
      }
    }

    const result = accumulator.getResult();
    if (result.toolCalls.length > 0 && callbacks.onToolCalls) {
      callbacks.onToolCalls(result.toolCalls);
    }
    return result;
  }
}
