import type {
  AgentTurnInput,
  AgentTurnResponseWithMeta,
  LLMProvider,
  TurnStreamHooks,
} from '../protocol/types.ts';

export class AgentHttpError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'AgentHttpError';
    this.status = status;
    this.code = code;
  }
}

/**
 * HTTP + SSE streaming adapter for Netlify Function + Netlify AI Gateway (/api/agent-turn).
 */
export class HttpAgentProvider implements LLMProvider {
  readonly id = 'netlify-ai-gateway-http';
  private readonly endpoint: string;

  constructor(endpoint = '/api/agent-turn') {
    this.endpoint = endpoint;
  }

  async generateTurn(
    input: AgentTurnInput,
    hooks?: TurnStreamHooks,
  ): Promise<AgentTurnResponseWithMeta> {
    const wantsStream = Boolean(hooks?.onTextDelta);
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(wantsStream ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify({
        sessionId: input.sessionId,
        userText: input.userText,
        image: input.image,
        videoKeyframes: input.videoKeyframes,
        audioClip: input.audioClip,
        replyTo: input.replyTo,
        pastInterests: input.pastInterests,
        voiceMode: input.voiceMode,
        selectedOptionId: input.selectedOptionId,
        routingHint: input.routingHint,
        targetMove: input.targetMove,
        profile: input.profile,
        session: input.session,
        systemPrompt: input.systemPrompt,
        blueprint: input.blueprint,
      }),
    });

    if (!res.ok) {
      let code: string | undefined;
      let errMsg = `Agent endpoint error (${res.status})`;
      try {
        const parsed = (await res.json()) as { code?: string; error?: string };
        code = parsed.code;
        if (parsed.error) errMsg = parsed.error;
      } catch {
        // Non-JSON error body
      }
      throw new AgentHttpError(errMsg, res.status, code);
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('text/event-stream') && res.body) {
      return this.readSseStream(res.body, hooks);
    }

    return (await res.json()) as AgentTurnResponseWithMeta;
  }

  private async readSseStream(
    body: ReadableStream<Uint8Array>,
    hooks?: TurnStreamHooks,
  ): Promise<AgentTurnResponseWithMeta> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulatedText = '';
    let finalPayload: AgentTurnResponseWithMeta | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() ?? '';

      for (const chunk of chunks) {
        const lines = chunk.split('\n');
        let eventName = 'message';
        let dataStr = '';
        for (const line of lines) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataStr += line.slice(5).trim();
          }
        }
        if (!dataStr) continue;

        if (eventName === 'text') {
          const parsed = JSON.parse(dataStr) as { delta?: string };
          if (parsed.delta) {
            accumulatedText += parsed.delta;
            hooks?.onTextDelta?.(accumulatedText);
          }
        } else if (eventName === 'done') {
          finalPayload = JSON.parse(dataStr) as AgentTurnResponseWithMeta;
        } else if (eventName === 'error') {
          const err = JSON.parse(dataStr) as { error?: string; code?: string };
          throw new AgentHttpError(
            err.error ?? 'Stream generation error',
            502,
            err.code,
          );
        }
      }
    }

    if (!finalPayload) {
      throw new AgentHttpError('Stream ended before completion', 502, 'STREAM_INCOMPLETE');
    }
    return finalPayload;
  }
}
