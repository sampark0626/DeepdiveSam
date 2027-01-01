import type {
  AgentTurnInput,
  AgentTurnResponseWithMeta,
  LLMProvider,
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
 * HTTP adapter for M2 (Netlify Function + Netlify AI Gateway at /api/agent-turn).
 * Keeps src/agent-core completely decoupled from any specific backend or UI.
 */
export class HttpAgentProvider implements LLMProvider {
  readonly id = 'netlify-ai-gateway-http';
  private readonly endpoint: string;

  constructor(endpoint = '/api/agent-turn') {
    this.endpoint = endpoint;
  }

  async generateTurn(input: AgentTurnInput): Promise<AgentTurnResponseWithMeta> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: input.sessionId,
        userText: input.userText,
        image: input.image,
        videoKeyframes: input.videoKeyframes,
        audioClip: input.audioClip,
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

    return (await res.json()) as AgentTurnResponseWithMeta;
  }
}
