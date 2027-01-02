import { describe, expect, it } from 'vitest';
import {
  AgentHttpError,
  applyMemoryPatch,
  buildAgentSystemPrompt,
  createInitialState,
  DeepDiveAgent,
  extractFirstJsonObject,
  extractMediaQueries,
  extractPastInterests,
  extractReferencedMedia,
  inferAudienceHeuristic,
  LocalPocProvider,
  normalizeAgentTurnOutput,
  parseMicroRouterDecision,
  ResilientAgentProvider,
  selectEligiblePastInterests,
  splitStreamPayload,
  STREAM_JSON_DELIMITER,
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

  it('infers child audience from question phrasing and produces reverse_quiz automatically', async () => {
    expect(inferAudienceHeuristic('구름은 물인데 왜 안 떨어져? 쉽게 알려줘')).toBe('child');
    expect(inferAudienceHeuristic('중학생 수행평가용으로 정리해줘')).toBe('teen');
    expect(inferAudienceHeuristic('아마로네와 아파시멘토의 구조적 차이')).toBe('adult');

    const store = new InMemoryStore();
    const agent = new DeepDiveAgent(new LocalPocProvider(), store);

    const start = await agent.startSession('구름은 물인데 왜 안 떨어져? 쉽게 알려줘');
    expect(start.session.inferredAudience).toBe('child');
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
          inferredAudience: 'adult',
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
    const out = normalizeAgentTurnOutput(parsed, 'brag_card', '커피 산미', 'child');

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

  it('parses fenced micro-router JSON including inferredAudience and falls back cleanly', () => {
    const valid = parseMicroRouterDecision(
      '```json\n{"tier":"frontier","modality":"image_aesthetic","needsCascade":false,"inferredAudience":"child","recommendedMove":"contrast_cases","reason":"구도 비평 필요"}\n```',
      { hasImage: true, hasVideoKeyframes: false },
    );
    expect(valid.tier).toBe('frontier');
    expect(valid.model).toBe('gemini-3.1-pro-preview');
    expect(valid.modality).toBe('image_aesthetic');
    expect(valid.needsCascade).toBe(false);
    expect(valid.inferredAudience).toBe('child');
    expect(valid.recommendedMove).toBe('contrast_cases');

    const fallback = parseMicroRouterDecision('not json', {
      hasImage: false,
      hasVideoKeyframes: true,
      userText: '쉽게 설명해줘',
    });
    expect(fallback.tier).toBe('frontier');
    expect(fallback.modality).toBe('video_keyframes');
    expect(fallback.needsCascade).toBe(true);
    expect(fallback.inferredAudience).toBe('child');
  });

  it('preserves lookahead recommendedTier and handles videoKeyframes in DeepDiveAgent', async () => {
    const normalized = normalizeAgentTurnOutput(
      {
        move: 'co_plan',
        replyText: '어느 각도로 파볼까요?',
        blocks: [
          {
            type: 'co_plan',
            question: '방향 선택',
            options: [
              {
                id: 'o1',
                label: '원리 파헤치기',
                hook: '반전 포인트',
                recommendedTier: 'frontier',
                recommendedMove: 'contrast_cases',
              },
            ],
          },
        ],
        branchHooks: [
          {
            id: 'h1',
            label: '빠른 팩트만 보기',
            tease: '요약',
            recommendedTier: 'lite',
            recommendedMove: 'brag_card',
          },
          {
            id: 'h2',
            label: '비교 안목 키우기',
            tease: '대조',
            recommendedTier: 'mid',
            recommendedMove: 'contrast_cases',
          },
        ],
      },
      'co_plan',
      '테니스 포핸드',
      'adult',
    );

    if (normalized.blocks[0]?.type === 'co_plan') {
      expect(normalized.blocks[0].options[0]?.recommendedTier).toBe('frontier');
      expect(normalized.blocks[0].options[0]?.recommendedMove).toBe('contrast_cases');
    }
    expect(normalized.branchHooks[0]?.recommendedTier).toBe('lite');
    expect(normalized.branchHooks[1]?.recommendedTier).toBe('mid');

    const agent = new DeepDiveAgent(new LocalPocProvider(), new InMemoryStore());
    const start = await agent.startSession('축구 인사이드 킥', {
      videoKeyframes: {
        name: 'kick.mp4',
        durationSec: 4.2,
        frames: [
          { timestampSec: 0.4, mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA==' },
          { timestampSec: 2.0, mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,BB==' },
        ],
      },
    });
    expect(start.turnOutput._meta?.routing?.modality).toBe('video_keyframes');
    expect(start.session.messages[0]?.videoKeyframes?.frames.length).toBe(2);
    expect(start.session.messages[1]?.routing?.source).toBe('video_cascade');
  });

  it('includes spoken-brevity instructions when voiceMode is enabled', () => {
    const base = createInitialState('adult');
    const prompt = buildAgentSystemPrompt(
      base.profile,
      {
        id: 's-voice',
        title: '음성 테스트',
        createdAtIso: '2027-01-01T00:00:00.000Z',
        updatedAtIso: '2027-01-01T00:00:00.000Z',
        inferredAudience: 'adult',
        plan: null,
        messages: [],
      },
      'co_plan',
      undefined,
      { voiceMode: true },
    );
    expect(prompt).toContain('VOICE MODE:');
    expect(prompt).toContain('spoken Korean sentences');
  });

  it('normalizes alias predict fields, rejects empty placeholders, and refuses silent fallback on 502', async () => {
    const aliased = normalizeAgentTurnOutput(
      {
        move: 'predict_before_reveal',
        replyText: '질문해 볼게요.',
        blocks: [
          {
            type: 'predict',
            question: '아파시멘토의 특징은?',
            choices: ['포도를 건조해 농축', '바로 압착해 여과'],
            answer: '포도를 건조해 농축',
            explanation: '수분을 증발시켜 당분과 향을 응축하는 공법입니다.',
          },
          {
            type: 'predict',
            prompt: '빈 블록은 버려져야 함',
            options: [{ id: 'x1' }, { id: 'x2' }],
          },
        ],
      },
      'predict_before_reveal',
      '아파시멘토',
      'adult',
    );
    expect(aliased.blocks.length).toBe(1);
    if (aliased.blocks[0]?.type === 'predict') {
      expect(aliased.blocks[0].options[0]?.label).toBe('포도를 건조해 농축');
      expect(aliased.blocks[0].twistExplanation).toContain('수분을 증발');
    }

    const s0 = createInitialState('adult');
    const updated = applyMemoryPatch(
      {
        ...s0,
        sessions: [
          {
            id: 's-title',
            title: '어제 아팠 시 멘터',
            createdAtIso: '2027-01-01T00:00:00.000Z',
            updatedAtIso: '2027-01-01T00:00:00.000Z',
            inferredAudience: 'adult',
            plan: null,
            messages: [],
          },
        ],
      },
      's-title',
      { sessionTitleUpdate: '아파시멘토 와인 탐구' },
      '2027-01-01T00:01:00.000Z',
    );
    expect(updated.sessions[0]?.title).toBe('아파시멘토 와인 탐구');

    const fail502: LLMProvider = {
      id: 'mock-502',
      async generateTurn() {
        throw new AgentHttpError('Bad gateway', 502, 'GENERATION_FAILED');
      },
    };
    const resilient = new ResilientAgentProvider(fail502, new LocalPocProvider());
    const agent = new DeepDiveAgent(resilient, new InMemoryStore());
    await expect(agent.startSession('아파시멘토')).rejects.toThrow('잠시 AI 응답이 지연');
  });

  it('deletes a single session with its artifacts and clears all sessions cleanly', async () => {
    const store = new InMemoryStore();
    const agent = new DeepDiveAgent(new LocalPocProvider(), store);

    const s1 = await agent.startSession('와인 아파시멘토');
    await agent.sendTurn(s1.session.id, '원리');
    await agent.sendTurn(s1.session.id, '비교');
    await agent.sendTurn(s1.session.id, '뽐내기');
    const s2 = await agent.startSession('축구 커브볼');

    expect(agent.getState().sessions.length).toBe(2);
    expect(agent.getState().bragCards.length).toBe(1);

    const afterDelete = agent.deleteSession(s1.session.id);
    expect(afterDelete.sessions.length).toBe(1);
    expect(afterDelete.sessions[0]?.id).toBe(s2.session.id);
    expect(afterDelete.bragCards.length).toBe(0);
    expect(afterDelete.activeSessionId).toBe(s2.session.id);

    const afterClear = agent.clearSessions();
    expect(afterClear.sessions.length).toBe(0);
    expect(afterClear.activeSessionId).toBeNull();
    expect(afterClear.nodes.length).toBe(0);
  });

  it('splits streaming delimiter payloads, extracts media queries, and normalizes media blocks', () => {
    const raw = `아파시멘토는 포도를 말려 풍미를 응축하는 기법이에요.\n${STREAM_JSON_DELIMITER}\n{"move":"lexicon_extract","mediaQueries":[{"query":"Appassimento","caption":"건조 과정"}],"videoQueries":[{"query":"아파시멘토 와인","title":"아파시멘토 3분 정리","reason":"건조 원리 이해"}],"blocks":[{"type":"media","title":"참고 자료","items":[{"kind":"image","title":"Appassimento","url":"https://en.wikipedia.org/wiki/Straw_wine","thumbnailUrl":"https://upload.wikimedia.org/example.jpg"},{"kind":"link","title":"잘못된 URL 제거","url":"javascript:alert(1)"}]}]}`;
    const split = splitStreamPayload(raw);
    expect(split.replyText).toContain('포도를 말려');
    const json = JSON.parse(split.jsonPart) as unknown;
    const queries = extractMediaQueries(json);
    expect(queries.mediaQueries[0]?.query).toBe('Appassimento');
    expect(queries.videoQueries[0]?.query).toBe('아파시멘토 와인');

    const normalized = normalizeAgentTurnOutput(json, 'lexicon_extract', '아파시멘토', 'adult');
    expect(normalized.blocks[0]?.type).toBe('media');
    if (normalized.blocks[0]?.type === 'media') {
      expect(normalized.blocks[0].items.length).toBe(1);
      expect(normalized.blocks[0].items[0]?.url).toContain('https://');
    }
  });

  it('generates/migrates learnerId, extracts past interests, filters referencedMedia, and propagates replyTo', async () => {
    const legacyState = createInitialState('adult');
    delete (legacyState.profile as unknown as Record<string, unknown>).learnerId;

    const store = new InMemoryStore();
    store.save(legacyState);

    let capturedInput: AgentTurnInput | undefined;
    const captureProvider: LLMProvider = {
      id: 'capture',
      async generateTurn(input) {
        capturedInput = input;
        return {
          move: input.targetMove,
          replyText: '지난 관심사와 연결해 답변드릴게요.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '가지 1', tease: '팁' },
            { id: 'h2', label: '가지 2', tease: '심화' },
          ],
          referencedMedia: [
            { kind: 'media', title: 'Amarone', url: 'https://en.wikipedia.org/wiki/Amarone', sourceLabel: 'Wikipedia' },
          ],
          memoryPatch: {
            addNodes: [{ id: `n-${input.sessionId}`, label: '핵심 개념', summary: '요약', kind: 'concept' }],
            addLexicon: [{ broadCategory: '관찰', axis: '산미', term: '마이야르', meaning: '갈변 반응' }],
          },
        };
      },
    };

    const agent = new DeepDiveAgent(captureProvider, store);
    expect(agent.getState().profile.learnerId).toMatch(/^lrn-/);

    const s1 = await agent.startSession('커피 로스팅');
    const s2 = await agent.startSession('스테이크 시어링', {
      replyTo: { kind: 'media', title: 'Maillard', url: 'https://en.wikipedia.org/wiki/Maillard_reaction' },
    });

    const past = extractPastInterests(agent.getState(), s2.session.id, 8);
    expect(past.length).toBe(1);
    expect(past[0]?.sessionId).toBe(s1.session.id);
    expect(past[0]?.keyTerms).toContain('마이야르');
    expect(capturedInput?.pastInterests?.[0]?.title).toBe('커피 로스팅');
    expect(capturedInput?.replyTo?.title).toBe('Maillard');
    expect(s2.session.messages[0]?.replyTo?.title).toBe('Maillard');
    expect(s2.session.messages[1]?.referencedMedia?.[0]?.title).toBe('Amarone');

    const filtered = extractReferencedMedia(
      {
        referencedMedia: [
          { title: 'amarone', url: 'https://evil.example/fake' },
          { title: 'Hallucinated', url: 'https://evil.example/unknown' },
        ],
      },
      [{ title: 'Amarone', url: 'https://en.wikipedia.org/wiki/Amarone', sourceLabel: 'Wikipedia' }],
    );
    expect(filtered.length).toBe(1);
    expect(filtered[0]?.url).toBe('https://en.wikipedia.org/wiki/Amarone');
  });

  it('gates past interests on Turn 2+ and enforces strict no-forcing prompt policy', () => {
    const past = [
      {
        sessionId: 'old-wine',
        title: '아마로네와 아파시멘토의 상관관계',
        updatedAtIso: '2027-01-02T08:00:00.000Z',
        audience: 'adult' as const,
        keyTerms: ['아파시멘토'],
        concepts: ['아마로네'],
      },
    ];
    const baseSession = {
      id: 's-art',
      title: '미셸 들라크루아',
      createdAtIso: '2027-01-02T09:00:00.000Z',
      updatedAtIso: '2027-01-02T09:00:00.000Z',
      inferredAudience: 'adult' as const,
      plan: null,
      messages: [],
    };

    // Turn 1 passes silent background (max 3)
    const turn1 = selectEligiblePastInterests(baseSession, '미셸 들라크루아 전시 궁금해', past);
    expect(turn1.length).toBe(1);

    // Turn 2 without recall cue drops unrelated past interests
    const turn2Session = {
      ...baseSession,
      messages: [
        { id: 'u1', role: 'user' as const, text: '전시 볼까 해요', createdAtIso: '2027-01-02T09:00:00.000Z' },
        { id: 'a1', role: 'agent' as const, text: '파리의 따뜻한 기억을 그리는 화가예요.', createdAtIso: '2027-01-02T09:00:01.000Z' },
      ],
    };
    expect(selectEligiblePastInterests(turn2Session, '오늘 전시 다녀왔는데 재미있네요', past)).toEqual([]);

    // Explicit recall cue allows it
    expect(
      selectEligiblePastInterests(turn2Session, '지난번에 얘기한 아마로네랑 비교하면 어때?', past).length,
    ).toBe(1);

    // Already mentioned by agent excludes it unless user mentions it
    const repeatedSession = {
      ...baseSession,
      messages: [
        { id: 'u1', role: 'user' as const, text: '전시 볼까 해요', createdAtIso: '2027-01-02T09:00:00.000Z' },
        { id: 'a1', role: 'agent' as const, text: '아마로네처럼 숙성된 감성이에요.', createdAtIso: '2027-01-02T09:00:01.000Z' },
      ],
    };
    expect(selectEligiblePastInterests(repeatedSession, '지난번 관심사랑 연결해 줘', past)).toEqual([]);
    expect(selectEligiblePastInterests(repeatedSession, '아마로네 얘기는 왜 했어?', past).length).toBe(1);

    const prompt = buildAgentSystemPrompt(
      createInitialState('adult').profile,
      baseSession,
      'co_plan',
      undefined,
      { pastInterests: turn1 },
    );
    expect(prompt).toContain('STRICT NO-FORCING RULE');
    expect(prompt).toContain('NEVER force a past topic into a simile or metaphor');
  });

  it('parses malformed stream delimiters and trailing JSON noise without leaking raw JSON', () => {
    // Live iPhone bug: missing closing ">>>"
    const missingClose = splitStreamPayload(
      '들라크루아의 겨울은 기억의 온도를 높이는 장치예요.\n<<<JSON { "move": "contrast_cases", "blocks": [] }',
    );
    expect(missingClose.replyText).toBe('들라크루아의 겨울은 기억의 온도를 높이는 장치예요.');
    expect((JSON.parse(missingClose.jsonPart) as { move: string }).move).toBe('contrast_cases');

    // Variant <<json>>
    const twoBrackets = splitStreamPayload('짧은 응답입니다.\n<<json>>{"move":"brag_card","blocks":[]}');
    expect(twoBrackets.replyText).toBe('짧은 응답입니다.');
    expect((JSON.parse(twoBrackets.jsonPart) as { move: string }).move).toBe('brag_card');

    // Fenced JSON without delimiter
    const fencedOnly = splitStreamPayload('본문 설명입니다.\n```json\n{"move":"predict_before_reveal","blocks":[]}\n```');
    expect(fencedOnly.replyText).toBe('본문 설명입니다.');
    expect((JSON.parse(fencedOnly.jsonPart) as { move: string }).move).toBe('predict_before_reveal');

    // Bare JSON with stray trailing text after closing brace
    const bareWithTail = splitStreamPayload('본문입니다.\n{"move":"co_plan","blocks":[]} trailing text');
    expect(bareWithTail.replyText).toBe('본문입니다.');
    expect(extractFirstJsonObject('prefix {"a":{"b":1}} suffix')).toBe('{"a":{"b":1}}');
    expect((JSON.parse(bareWithTail.jsonPart) as { move: string }).move).toBe('co_plan');
  });
});
