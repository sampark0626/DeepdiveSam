import { applyMemoryPatch, createInitialState } from '../memory/reducer.ts';
import {
  buildAgentSystemPrompt,
  selectNextPedagogicalMove,
} from '../pedagogy/policy.ts';
import type {
  AgePreset,
  AgentTurnOutput,
  AgentWorkspaceState,
  ChatMessage,
  DeepDiveSession,
  DomainBlueprint,
  ImageAttachment,
  LLMProvider,
  MemoryStore,
} from '../protocol/types.ts';

export interface StartSessionResult {
  state: AgentWorkspaceState;
  session: DeepDiveSession;
  turnOutput: AgentTurnOutput;
}

export class DeepDiveAgent {
  private state: AgentWorkspaceState;
  private readonly provider: LLMProvider;
  private readonly store: MemoryStore;

  constructor(provider: LLMProvider, store: MemoryStore) {
    this.provider = provider;
    this.store = store;
    this.state = store.load() ?? createInitialState('adult');
  }

  getState(): AgentWorkspaceState {
    return this.state;
  }

  getProviderId(): string {
    return this.provider.id;
  }

  setAgePreset(agePreset: AgePreset): AgentWorkspaceState {
    this.state = {
      ...this.state,
      profile: {
        ...this.state.profile,
        agePreset,
      },
    };
    this.store.save(this.state);
    return this.state;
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
    image?: ImageAttachment,
    blueprint?: DomainBlueprint,
    nowIso = new Date().toISOString(),
  ): Promise<StartSessionResult> {
    const trimmed = sparkText.trim() || (image ? `${image.name} 호기심 탐구` : '새 호기심 탐구');
    const sessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const session: DeepDiveSession = {
      id: sessionId,
      title: trimmed.length > 36 ? `${trimmed.slice(0, 36)}...` : trimmed,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      agePresetAtStart: this.state.profile.agePreset,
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
      image,
      blueprint,
      nowIso,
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
      selectedOptionId?: string;
      blueprint?: DomainBlueprint;
      nowIso?: string;
    },
  ): Promise<AgentTurnOutput> {
    const nowIso = options?.nowIso ?? new Date().toISOString();
    const session = this.state.sessions.find((s) => s.id === sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'user',
      text: userText,
      image: options?.image,
      createdAtIso: nowIso,
    };

    const sessionWithUser: DeepDiveSession = {
      ...session,
      updatedAtIso: nowIso,
      messages: [...session.messages, userMsg],
    };

    const targetMove = selectNextPedagogicalMove(sessionWithUser, this.state.profile);
    const systemPrompt = buildAgentSystemPrompt(
      this.state.profile,
      sessionWithUser,
      targetMove,
      options?.blueprint,
    );

    const turnOutput = await this.provider.generateTurn({
      sessionId,
      userText,
      image: options?.image,
      selectedOptionId: options?.selectedOptionId,
      targetMove,
      profile: this.state.profile,
      session: sessionWithUser,
      systemPrompt,
      blueprint: options?.blueprint,
    });

    const agentMsg: ChatMessage = {
      id: `msg-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'agent',
      text: turnOutput.replyText,
      move: turnOutput.move,
      blocks: turnOutput.blocks,
      branchHooks: turnOutput.branchHooks,
      createdAtIso: nowIso,
    };

    const nextSessions = this.state.sessions.map((s) =>
      s.id === sessionId
        ? {
            ...sessionWithUser,
            messages: [...sessionWithUser.messages, agentMsg],
          }
        : s,
    );

    const baseState: AgentWorkspaceState = {
      ...this.state,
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
}
