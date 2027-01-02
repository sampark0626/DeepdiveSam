import { applyMemoryPatch, createInitialState } from '../memory/reducer.ts';
import {
  buildAgentSystemPrompt,
  inferAudienceHeuristic,
  selectNextPedagogicalMove,
} from '../pedagogy/policy.ts';
import type {
  AgentTurnResponseWithMeta,
  AgentWorkspaceState,
  AudienceLevel,
  AudioClipAttachment,
  ChatMessage,
  DeepDiveSession,
  DomainBlueprint,
  ImageAttachment,
  LLMProvider,
  MemoryStore,
  RoutingHint,
  VideoKeyframesAttachment,
} from '../protocol/types.ts';

export interface StartSessionResult {
  state: AgentWorkspaceState;
  session: DeepDiveSession;
  turnOutput: AgentTurnResponseWithMeta;
}

function normalizeLegacyAudience(value: unknown): AudienceLevel {
  if (value === 'child' || value === 'teen' || value === 'adult') return value;
  if (value === 'elementary_low' || value === 'elementary_high') return 'child';
  if (value === 'middle_high') return 'teen';
  return 'adult';
}

function migrateWorkspaceState(raw: AgentWorkspaceState | null): AgentWorkspaceState {
  if (!raw) return createInitialState('adult');
  const rawProfile = raw.profile as unknown as Record<string, unknown>;
  const defaultAudience = normalizeLegacyAudience(
    rawProfile.defaultAudience ?? rawProfile.agePreset,
  );
  const sessions = (raw.sessions ?? []).map((s) => {
    const rs = s as unknown as Record<string, unknown>;
    return {
      ...s,
      inferredAudience: normalizeLegacyAudience(
        rs.inferredAudience ?? rs.agePresetAtStart ?? defaultAudience,
      ),
    };
  });

  return {
    ...raw,
    profile: {
      ...raw.profile,
      defaultAudience,
    },
    sessions,
  };
}

export class DeepDiveAgent {
  private state: AgentWorkspaceState;
  private readonly provider: LLMProvider;
  private readonly store: MemoryStore;

  constructor(provider: LLMProvider, store: MemoryStore) {
    this.provider = provider;
    this.store = store;
    this.state = migrateWorkspaceState(store.load());
  }

  getState(): AgentWorkspaceState {
    return this.state;
  }

  getProviderId(): string {
    return this.provider.id;
  }

  setActiveSession(sessionId: string | null): AgentWorkspaceState {
    this.state = {
      ...this.state,
      activeSessionId: sessionId,
    };
    this.store.save(this.state);
    return this.state;
  }

  async startSession(
    sparkText: string,
    options?: {
      image?: ImageAttachment;
      videoKeyframes?: VideoKeyframesAttachment;
      audioClip?: AudioClipAttachment;
      voiceMode?: boolean;
      blueprint?: DomainBlueprint;
      nowIso?: string;
      onTextDelta?: (accumulatedText: string) => void;
    },
  ): Promise<StartSessionResult> {
    const nowIso = options?.nowIso ?? new Date().toISOString();
    const trimmed =
      sparkText.trim() ||
      (options?.audioClip
        ? '음성 질문'
        : options?.videoKeyframes
          ? `${options.videoKeyframes.name} 동작 탐구`
          : options?.image
            ? `${options.image.name} 호기심 탐구`
            : '새 호기심 탐구');

    const sessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const session: DeepDiveSession = {
      id: sessionId,
      title: trimmed.length > 36 ? `${trimmed.slice(0, 36)}...` : trimmed,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      inferredAudience: inferAudienceHeuristic(trimmed),
      plan: null,
      messages: [],
    };

    this.state = {
      ...this.state,
      sessions: [session, ...this.state.sessions],
      activeSessionId: sessionId,
    };
    this.store.save(this.state);

    const turnOutput = await this.sendTurn(sessionId, trimmed, {
      image: options?.image,
      videoKeyframes: options?.videoKeyframes,
      audioClip: options?.audioClip,
      voiceMode: options?.voiceMode,
      blueprint: options?.blueprint,
      nowIso,
      onTextDelta: options?.onTextDelta,
    });

    const updatedSession = this.state.sessions.find((s) => s.id === sessionId)!;
    return {
      state: this.state,
      session: updatedSession,
      turnOutput,
    };
  }

  async sendTurn(
    sessionId: string,
    userText: string,
    options?: {
      image?: ImageAttachment;
      videoKeyframes?: VideoKeyframesAttachment;
      audioClip?: AudioClipAttachment;
      voiceMode?: boolean;
      selectedOptionId?: string;
      routingHint?: RoutingHint;
      blueprint?: DomainBlueprint;
      nowIso?: string;
      onTextDelta?: (accumulatedText: string) => void;
    },
  ): Promise<AgentTurnResponseWithMeta> {
    const nowIso = options?.nowIso ?? new Date().toISOString();
    const session = this.state.sessions.find((s) => s.id === sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'user',
      text: userText || (options?.audioClip ? '음성 메시지' : ''),
      image: options?.image,
      videoKeyframes: options?.videoKeyframes,
      createdAtIso: nowIso,
    };

    const sessionWithUser: DeepDiveSession = {
      ...session,
      updatedAtIso: nowIso,
      messages: [...session.messages, userMsg],
    };

    const targetMove =
      options?.routingHint?.move ??
      selectNextPedagogicalMove(sessionWithUser, this.state.profile);
    const systemPrompt = buildAgentSystemPrompt(
      this.state.profile,
      sessionWithUser,
      targetMove,
      options?.blueprint,
      { voiceMode: options?.voiceMode },
    );

    const turnOutput = await this.provider.generateTurn(
      {
        sessionId,
        userText: userMsg.text,
        image: options?.image,
        videoKeyframes: options?.videoKeyframes,
        audioClip: options?.audioClip,
        voiceMode: options?.voiceMode,
        selectedOptionId: options?.selectedOptionId,
        routingHint: options?.routingHint,
        targetMove,
        profile: this.state.profile,
        session: sessionWithUser,
        systemPrompt,
        blueprint: options?.blueprint,
      },
      options?.onTextDelta ? { onTextDelta: options.onTextDelta } : undefined,
    );

    const transcript = turnOutput._meta?.transcript?.trim();
    const resolvedUserMessages = transcript
      ? sessionWithUser.messages.map((m) =>
          m.id === userMsg.id ? { ...m, text: transcript } : m,
        )
      : sessionWithUser.messages;

    const resolvedTitle =
      transcript && session.title === '음성 질문'
        ? transcript.length > 36
          ? `${transcript.slice(0, 36)}...`
          : transcript
        : session.title;

    const nextAudience =
      turnOutput._meta?.routing?.inferredAudience ?? session.inferredAudience;

    const agentMsg: ChatMessage = {
      id: `msg-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'agent',
      text: turnOutput.replyText,
      move: turnOutput.move,
      routing: turnOutput._meta?.routing,
      blocks: turnOutput.blocks,
      branchHooks: turnOutput.branchHooks,
      createdAtIso: nowIso,
    };

    const nextSessions = this.state.sessions.map((s) =>
      s.id === sessionId
        ? {
            ...sessionWithUser,
            title: resolvedTitle,
            inferredAudience: nextAudience,
            messages: [...resolvedUserMessages, agentMsg],
          }
        : s,
    );

    const baseState: AgentWorkspaceState = {
      ...this.state,
      profile: {
        ...this.state.profile,
        defaultAudience: nextAudience,
      },
      sessions: nextSessions,
    };

    this.state = applyMemoryPatch(baseState, sessionId, turnOutput.memoryPatch, nowIso);
    this.store.save(this.state);
    return turnOutput;
  }

  completeReignition(reignitionId: string): AgentWorkspaceState {
    this.state = {
      ...this.state,
      reignitionQueue: this.state.reignitionQueue.map((item) =>
        item.id === reignitionId ? { ...item, completed: true } : item,
      ),
    };
    this.store.save(this.state);
    return this.state;
  }

  deleteSession(sessionId: string): AgentWorkspaceState {
    const removedNodeIds = new Set(
      this.state.nodes.filter((n) => n.sessionId === sessionId).map((n) => n.id),
    );
    this.state = {
      ...this.state,
      sessions: this.state.sessions.filter((s) => s.id !== sessionId),
      activeSessionId:
        this.state.activeSessionId === sessionId ? null : this.state.activeSessionId,
      nodes: this.state.nodes.filter((n) => n.sessionId !== sessionId),
      edges: this.state.edges.filter(
        (e) => !removedNodeIds.has(e.fromNodeId) && !removedNodeIds.has(e.toNodeId),
      ),
      lexicon: this.state.lexicon.filter((l) => l.sessionId !== sessionId),
      bragCards: this.state.bragCards.filter((b) => b.sessionId !== sessionId),
      reignitionQueue: this.state.reignitionQueue.filter((r) => r.sessionId !== sessionId),
    };
    this.store.save(this.state);
    return this.state;
  }

  clearSessions(): AgentWorkspaceState {
    this.state = {
      ...createInitialState(this.state.profile.defaultAudience),
    };
    this.store.save(this.state);
    return this.state;
  }
}
