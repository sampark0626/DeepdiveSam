import type {
  AgentTurnInput,
  AgentTurnResponseWithMeta,
  LLMProvider,
  RoutingDecision,
  TurnStreamHooks,
} from '../protocol/types.ts';
import { AgentHttpError } from './httpProvider.ts';

export interface ProviderRuntimeStatus {
  mode: 'pending' | 'live' | 'local-fallback';
  model?: string;
  routing?: RoutingDecision;
  reason?: string;
}

/**
 * Tries the live Netlify AI Gateway endpoint first.
 * Falls back to LocalPocProvider ONLY when running offline local Vite dev (404)
 * or before the first production deploy activates AI Gateway (AI_GATEWAY_INACTIVE).
 * Real production errors (500/502/504/timeouts) surface cleanly instead of
 * polluting conversations with dummy simulator templates.
 */
export class ResilientAgentProvider implements LLMProvider {
  readonly id = 'resilient-gateway-with-local-fallback';
  private readonly primary: LLMProvider;
  private readonly fallback: LLMProvider;
  private readonly onStatusChange?: (status: ProviderRuntimeStatus) => void;
  private status: ProviderRuntimeStatus = { mode: 'pending' };

  constructor(
    primary: LLMProvider,
    fallback: LLMProvider,
    onStatusChange?: (status: ProviderRuntimeStatus) => void,
  ) {
    this.primary = primary;
    this.fallback = fallback;
    this.onStatusChange = onStatusChange;
  }

  getStatus(): ProviderRuntimeStatus {
    return this.status;
  }

  private updateStatus(next: ProviderRuntimeStatus) {
    this.status = next;
    this.onStatusChange?.(next);
  }

  async generateTurn(
    input: AgentTurnInput,
    hooks?: TurnStreamHooks,
  ): Promise<AgentTurnResponseWithMeta> {
    try {
      const res = await this.primary.generateTurn(input, hooks);
      this.updateStatus({
        mode: 'live',
        model: res._meta?.model ?? res._meta?.routing?.model,
        routing: res._meta?.routing,
      });
      return res;
    } catch (err) {
      if (err instanceof AgentHttpError && err.status === 429) {
        throw new Error('요청이 잠시 몰렸습니다. 1분 정도 뒤에 다시 시도해 주세요.');
      }

      const isOfflineDevOnly =
        err instanceof AgentHttpError &&
        (err.status === 404 || err.code === 'AI_GATEWAY_INACTIVE');

      if (!isOfflineDevOnly) {
        throw new Error('잠시 AI 응답이 지연되었습니다. 방금 메시지를 다시 보내 주세요.');
      }

      const reason =
        err instanceof AgentHttpError ? (err.code ?? `HTTP ${err.status}`) : 'LOCAL_DEV_OFFLINE';

      const fallbackRes = await this.fallback.generateTurn(input, hooks);
      this.updateStatus({
        mode: 'local-fallback',
        model: fallbackRes._meta?.model,
        routing: fallbackRes._meta?.routing,
        reason,
      });
      return fallbackRes;
    }
  }
}
