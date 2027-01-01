import type {
  AgentTurnInput,
  AgentTurnResponseWithMeta,
  LLMProvider,
  RoutingDecision,
} from '../protocol/types.ts';
import { AgentHttpError } from './httpProvider.ts';

export interface ProviderRuntimeStatus {
  mode: 'pending' | 'live' | 'local-fallback';
  model?: string;
  routing?: RoutingDecision;
  reason?: string;
}

/**
 * Tries the live Netlify AI Gateway endpoint first, and gracefully falls back
 * to the local POC simulator when running plain local dev (404) or before
 * the first production deploy activates AI Gateway (503).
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

  async generateTurn(input: AgentTurnInput): Promise<AgentTurnResponseWithMeta> {
    try {
      const res = await this.primary.generateTurn(input);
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

      const reason =
        err instanceof AgentHttpError
          ? err.code ?? `HTTP ${err.status}`
          : 'LOCAL_DEV_OFFLINE';

      const fallbackRes = await this.fallback.generateTurn(input);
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
