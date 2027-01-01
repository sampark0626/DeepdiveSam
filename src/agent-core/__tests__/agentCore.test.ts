import { describe, expect, it } from 'vitest';
import {
  AgentHttpError,
  applyMemoryPatch,
  createInitialState,
  DeepDiveAgent,
  LocalPocProvider,
  normalizeAgentTurnOutput,
  ResilientAgentProvider,
  stripJsonFences,
  type AgentTurnInput,
  type AgentWorkspaceState,
  type LLMProvider,
  type MemoryStore,
} from '../index.ts';

class InMemoryStore implements MemoryStore {
  private state: AgentWorkspaceState | null = null;
  load(): AgentWorkspaceState | null {
    return this.state;
  }
  save(state: AgentWorkspaceState): void {
    this.state = state;
  }
}

describe('DeepdiveSam agent-core (domain-agnostic & UI-independent)', () => {
  it('runs full pedagogical sequence for any arbitrary topic without domain lock-in', async () => {
    const store = new InMemoryStore();
    const agent = new DeepDiveAgent(new LocalPocProvider(), store);

    const start = await agent.startSession('비 온 뒤 흙냄새가 나는 이유');
    expect(start.turnOutput.move).toBe('co_plan');
    expect(start.turnOutput.blocks[0]?.type).toBe('co_plan');
    expect(start.state.nodes.length).toBe(1);

    const t2 = await agent.sendTurn(start.session.id, '핵심 원리 한 방에 꿰기');
    expect(t2.move).toBe('predict_before_reveal');
    expect(t2.blocks[0]?.type).toBe('predict');

    const t3 = await agent.sendTurn(start.session.id, '비슷한 2가지를 나란히 대조해 보기');
    expect(t3.move).toBe('contrast_cases');
    expect(t3.blocks[0]?.type).toBe('contrast');

    const t4 = await agent.sendTurn(start.session.id, '핵심 어휘 + 한 마디 뽐내기 카드 받기');
    expect(t4.move).toBe('brag_card');
    expect(t4.blocks.some((b) => b.type === 'lexicon')).toBe(true);
    expect(t4.blocks.some((b) => b.type === 'brag')).toBe(true);

    const state = agent.getState();
    expect(state.lexicon.length).toBe(1);
    expect(state.bragCards.length).toBe(1);
    expect(state.bragCards[0]?.mode).toBe('flex_line');
    expect(state.reignitionQueue.length).toBe(1);
    expect(state.profile.streakDays).toBe(1);
    expect(state.profile.totalMicroDives).toBe(4);
  });

  it('switches brag card mode to reverse_quiz for elementary age presets', async () => {
    const store = new InMemoryStore();
    const agent = new DeepDiveAgent(new LocalPocProvider(), store);
    agent.setAgePreset('elementary_high');

    const start = await agent.startSession('야구 커브볼은 왜 휘어질까?');
    await agent.sendTurn(start.session.id, '숨은 원리 추리하기');
    await agent.sendTurn(start.session.id, '비슷한 짝꿍이랑 비교');
    const t4 = await agent.sendTurn(start.session.id, '가족 퀴즈 카드 받기');

    const bragBlock = t4.blocks.find((b) => b.type === 'brag');
    expect(bragBlock?.type).toBe('brag');
    if (bragBlock?.type === 'brag') {
      expect(bragBlock.mode).toBe('reverse_quiz');
      expect(bragBlock.answerReveal).toBeTruthy();
    }
  });

  it('deduplicates nodes and lexicon entries and increments consecutive day streaks', () => {
    const s0 = createInitialState('adult');
    const sWithSession: AgentWorkspaceState = {
      ...s0,
      sessions: [
        {
          id: 's1',
          title: '바흐의 푸가',
          createdAtIso: '2027-01-01T00:00:00.000Z',
          updatedAtIso: '2027-01-01T00:00:00.000Z',
          agePresetAtStart: 'adult',
          plan: null,
          messages: [],
        },
      ],
    };

    const s1 = applyMemoryPatch(
      sWithSession,
      's1',
      {
        addNodes: [{ id: 'n1', label: '대위법', summary: '독립 성부', kind: 'concept' }],
        addLexicon: [
          {
            broadCategory: '음악 구조',
            axis: '성부 진행',
            term: '대위법',
            meaning: '둘 이상의 독립 선율이 조화를 이루는 기법',
          },
        ],
      },
      '2027-01-01T09:00:00.000Z',
    );

    const s2 = applyMemoryPatch(
      s1,
      's1',
      {
        addNodes: [{ id: 'n1', label: '대위법', summary: '중복 테스트', kind: 'concept' }],
        addLexicon: [
          {
            broadCategory: '음악 구조',
            axis: '성부 진행',
            term: '대위법',
            meaning: '중복 테스트',
          },
        ],
      },
      '2027-01-02T09:00:00.000Z',
    );

    expect(s2.nodes.length).toBe(1);
    expect(s2.lexicon.length).toBe(1);
    expect(s2.profile.streakDays).toBe(2);
  });

  it('normalizes fenced and partial LLM JSON safely', () => {
    const fenced = '```json\n{"replyText":"짧은 핵심 설명입니다.","blocks":[{"type":"brag","script":"한 줄 뽐내기"}]}\n```';
    const parsed = JSON.parse(stripJsonFences(fenced)) as unknown;
    const out = normalizeAgentTurnOutput(parsed, 'brag_card', '커피 산미', 'elementary_high');

    expect(out.move).toBe('brag_card');
    expect(out.branchHooks.length).toBeGreaterThanOrEqual(2);
    expect(out.blocks[0]?.type).toBe('brag');
    if (out.blocks[0]?.type === 'brag') {
      expect(out.blocks[0].mode).toBe('reverse_quiz');
    }
  });

  it('falls back gracefully from HTTP 503 to LocalPocProvider in ResilientAgentProvider', async () => {
    const failingPrimary: LLMProvider = {
      id: 'mock-http',
      async generateTurn(_input: AgentTurnInput) {
        throw new AgentHttpError('Gateway inactive', 503, 'AI_GATEWAY_INACTIVE');
      },
    };
    const resilient = new ResilientAgentProvider(failingPrimary, new LocalPocProvider());
    const agent = new DeepDiveAgent(resilient, new InMemoryStore());

    const res = await agent.startSession('고대 로마 아치 구조');
    expect(res.turnOutput.move).toBe('co_plan');
    expect(resilient.getStatus().mode).toBe('local-fallback');
    expect(resilient.getStatus().reason).toBe('AI_GATEWAY_INACTIVE');
  });
});
