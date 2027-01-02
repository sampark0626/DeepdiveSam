import { describe, expect, it } from 'vitest';
import {
  createInitialState,
  DEFAULT_TIER_MODELS,
  STREAM_JSON_DELIMITER,
  type AgentTurnInput,
} from '../../../src/agent-core/index.ts';
import {
  handleAgentTurn,
  type GenerateTextArgs,
} from '../agent-turn.mts';
import { enrichMediaBlock } from '../mediaEnricher.ts';
import type { BlobStoreLike } from '../memoryStore.ts';
import { handleMonitorRequest } from '../monitor.mts';

class InMemoryBlobStore implements BlobStoreLike {
  private readonly map = new Map<string, { data: unknown; metadata?: Record<string, unknown>; etag: string }>();

  async get(key: string): Promise<unknown> {
    return this.map.get(key)?.data ?? null;
  }

  async setJSON(
    key: string,
    value: unknown,
    options?: { metadata?: Record<string, unknown> },
  ): Promise<unknown> {
    const etag = `etag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.map.set(key, { data: structuredClone(value), metadata: options?.metadata, etag });
    return { modified: true, etag };
  }

  async list(options?: { prefix?: string }): Promise<{ blobs: { key: string; etag: string }[] }> {
    const prefix = options?.prefix ?? '';
    const blobs = Array.from(this.map.entries())
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, entry]) => ({ key, etag: entry.etag }));
    return { blobs };
  }

  async getWithMetadata(
    key: string,
  ): Promise<{ data: unknown; metadata?: Record<string, unknown>; etag?: string } | null> {
    const entry = this.map.get(key);
    if (!entry) return null;
    return { data: structuredClone(entry.data), metadata: entry.metadata, etag: entry.etag };
  }
}

function makeSampleInput(overrides?: Partial<AgentTurnInput>): AgentTurnInput {
  const base = createInitialState('adult');
  return {
    sessionId: 'sess-1',
    userText: '왜 커피는 식으면 더 시게 느껴질까?',
    targetMove: 'co_plan',
    profile: base.profile,
    session: {
      id: 'sess-1',
      title: '왜 커피는 식으면 더 시게 느껴질까?',
      createdAtIso: '2027-01-01T00:00:00.000Z',
      updatedAtIso: '2027-01-01T00:00:00.000Z',
      inferredAudience: 'adult',
      plan: null,
      messages: [],
    },
    systemPrompt: 'test system prompt',
    ...overrides,
  };
}

describe('netlify/functions/agent-turn.mts dynamic multimodal routing', () => {
  it('returns 503 AI_GATEWAY_INACTIVE when gateway env vars are absent', async () => {
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeSampleInput()),
    });

    const res = await handleAgentTurn(req, { hasGatewayEnv: () => false });
    expect(res.status).toBe(503);
    const data = (await res.json()) as { code: string };
    expect(data.code).toBe('AI_GATEWAY_INACTIVE');
  });

  it('returns 400 on invalid JSON body', async () => {
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      body: 'not-json',
    });

    const res = await handleAgentTurn(req, { hasGatewayEnv: () => true });
    expect(res.status).toBe(400);
  });

  it('skips micro-classifier when frontier_lookahead routingHint is provided', async () => {
    const calls: GenerateTextArgs[] = [];
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          routingHint: {
            tier: 'lite',
            move: 'brag_card',
            source: 'frontier_lookahead',
          },
        }),
      ),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      generateText: async (args) => {
        calls.push(args);
        return JSON.stringify({
          move: 'brag_card',
          replyText: '핵심 한 마디입니다.',
          blocks: [{ type: 'brag', mode: 'flex_line', script: '커피는 식을수록 산미가 선명해져요.' }],
          branchHooks: [
            { id: 'h1', label: '다음 질문 1', tease: '팁', recommendedTier: 'lite' },
            { id: 'h2', label: '다음 질문 2', tease: '심화', recommendedTier: 'frontier' },
          ],
        });
      },
    });

    expect(res.status).toBe(200);
    expect(calls.length).toBe(1);
    expect(calls[0]?.model).toBe(DEFAULT_TIER_MODELS.lite);

    const data = (await res.json()) as {
      _meta: { model: string; routing: { source: string; tier: string } };
    };
    expect(data._meta.routing.source).toBe('frontier_lookahead');
    expect(data._meta.routing.tier).toBe('lite');
  });

  it('invokes micro-AI classifier for free text and routes to the chosen tier', async () => {
    const calls: GenerateTextArgs[] = [];
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeSampleInput()),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      generateText: async (args) => {
        calls.push(args);
        if (calls.length === 1) {
          return JSON.stringify({
            tier: 'frontier',
            modality: 'text',
            needsCascade: false,
            inferredAudience: 'child',
            recommendedMove: 'co_plan',
            reason: '어린이 눈높이 호기심 탐구 시작',
          });
        }
        return JSON.stringify({
          move: 'co_plan',
          replyText: '커피 온도와 미각 반응에서 출발해 보시죠.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '원리', tease: '추리' },
            { id: 'h2', label: '비교', tease: '대조' },
          ],
        });
      },
    });

    expect(res.status).toBe(200);
    expect(calls.length).toBe(2);
    expect(calls[0]?.model).toBe(DEFAULT_TIER_MODELS.lite);
    expect(calls[1]?.model).toBe(DEFAULT_TIER_MODELS.frontier);
    const data = (await res.json()) as { _meta: { routing: { inferredAudience: string } } };
    expect(data._meta.routing.inferredAudience).toBe('child');
  });

  it('runs 2-stage OCR cascade for image_capture so frontier receives text only', async () => {
    const calls: GenerateTextArgs[] = [];
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          image: {
            name: 'label.jpg',
            mimeType: 'image/jpeg',
            dataUrl: 'data:image/jpeg;base64,AAAA',
          },
        }),
      ),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      generateText: async (args) => {
        calls.push(args);
        if (calls.length === 1) {
          return JSON.stringify({
            tier: 'frontier',
            modality: 'image_capture',
            needsCascade: true,
            recommendedMove: 'co_plan',
            reason: '텍스트 라벨 OCR 후 심층 코칭',
          });
        }
        if (calls.length === 2) {
          return '텍스트 추출: Primitivo, 14%, Puglia';
        }
        return JSON.stringify({
          move: 'co_plan',
          replyText: '추출한 라벨 정보를 바탕으로 탐구 방향을 잡아보시죠.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '공법 비교', tease: '대조' },
            { id: 'h2', label: '한 마디', tease: '뽐내기' },
          ],
        });
      },
    });

    expect(res.status).toBe(200);
    expect(calls.length).toBe(3);
    expect(calls[0]?.model).toBe(DEFAULT_TIER_MODELS.lite);
    expect(calls[1]?.model).toBe(DEFAULT_TIER_MODELS.lite);
    expect(calls[1]?.parts.some((p) => Boolean(p.inlineData))).toBe(true);
    expect(calls[2]?.model).toBe(DEFAULT_TIER_MODELS.frontier);
    expect(calls[2]?.parts.some((p) => Boolean(p.inlineData))).toBe(false);
    expect(calls[2]?.parts[0]?.text).toContain('Primitivo, 14%, Puglia');
  });

  it('runs 2-stage video keyframe cascade (mid observes frames -> frontier coaches text-only)', async () => {
    const calls: GenerateTextArgs[] = [];
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          userText: '내 축구 킥 폼 어때?',
          videoKeyframes: {
            name: 'kick.mp4',
            durationSec: 3.5,
            frames: [
              { timestampSec: 0.2, mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA==' },
              { timestampSec: 1.5, mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,BB==' },
            ],
          },
        }),
      ),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      generateText: async (args) => {
        calls.push(args);
        if (calls.length === 1) {
          return '동작 관찰: 디딤발이 공보다 살짝 뒤에 놓여 상체가 들림';
        }
        return JSON.stringify({
          move: 'contrast_cases',
          replyText: '디딤발 위치 하나만 바꿔도 임팩트 정확도가 확 달라집니다.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '1분 교정 드릴', tease: '실전' },
            { id: 'h2', label: '이상적 폼 대조', tease: '비교' },
          ],
        });
      },
    });

    expect(res.status).toBe(200);
    expect(calls.length).toBe(2);
    expect(calls[0]?.model).toBe(DEFAULT_TIER_MODELS.mid);
    expect(calls[0]?.parts.some((p) => Boolean(p.inlineData))).toBe(true);
    expect(calls[1]?.model).toBe(DEFAULT_TIER_MODELS.frontier);
    expect(calls[1]?.parts.some((p) => Boolean(p.inlineData))).toBe(false);
    expect(calls[1]?.parts[0]?.text).toContain('디딤발');

    const data = (await res.json()) as {
      _meta: { routing: { source: string; modality: string } };
    };
    expect(data._meta.routing.source).toBe('video_cascade');
    expect(data._meta.routing.modality).toBe('video_keyframes');
  });

  it('transcribes audioClip via lite model when userText is empty (iOS fallback)', async () => {
    const calls: GenerateTextArgs[] = [];
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          userText: '',
          audioClip: {
            mimeType: 'audio/mp4',
            dataUrl: 'data:audio/mp4;base64,AAAA',
            durationSec: 2.3,
          },
          voiceMode: true,
        }),
      ),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      generateText: async (args) => {
        calls.push(args);
        if (calls.length === 1) {
          return '와인은 왜 병을 눕혀서 보관해?';
        }
        if (calls.length === 2) {
          return JSON.stringify({
            tier: 'mid',
            modality: 'text',
            needsCascade: false,
            recommendedMove: 'predict_before_reveal',
            reason: '간단한 원리 예측 퀴즈 적합',
          });
        }
        return JSON.stringify({
          move: 'predict_before_reveal',
          replyText: '코르크가 마르지 않게 하려는 건데요, 혹시 안 마르면 무슨 일이 생길지 맞춰보실래요?',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '코르크가 마르면?', tease: '반전' },
            { id: 'h2', label: '스크류캡도 눕혀야 해?', tease: '비교' },
          ],
        });
      },
    });

    expect(res.status).toBe(200);
    expect(calls[0]?.model).toBe(DEFAULT_TIER_MODELS.lite);
    expect(calls[0]?.parts.some((p) => p.inlineData?.mimeType === 'audio/mp4')).toBe(true);

    const data = (await res.json()) as { _meta: { transcript?: string } };
    expect(data._meta.transcript).toBe('와인은 왜 병을 눕혀서 보관해?');
  });

  it('retries on mid model when frontier generation throws or times out', async () => {
    const calls: GenerateTextArgs[] = [];
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          routingHint: {
            tier: 'frontier',
            move: 'co_plan',
            source: 'frontier_lookahead',
          },
        }),
      ),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      generateText: async (args) => {
        calls.push(args);
        if (args.tier === 'frontier') {
          throw new Error('AbortError: timed out');
        }
        return JSON.stringify({
          move: 'co_plan',
          replyText: '고속 중급 모델로 바로 이어서 답해드릴게요.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '다음 질문 1', tease: '원리' },
            { id: 'h2', label: '다음 질문 2', tease: '비교' },
          ],
        });
      },
    });

    expect(res.status).toBe(200);
    expect(calls.length).toBe(2);
    expect(calls[0]?.tier).toBe('frontier');
    expect(calls[1]?.tier).toBe('mid');
    const data = (await res.json()) as { _meta: { model: string; routing: { tier: string } } };
    expect(data._meta.routing.tier).toBe('mid');
    expect(data._meta.model).toBe(DEFAULT_TIER_MODELS.mid);
  });

  it('enriches real Wikipedia image + YouTube video discovery card via enrichMediaBlock', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('wikipedia.org/api/rest_v1/page/summary/')) {
        return Response.json({
          title: 'Amarone',
          description: 'Italian dry red wine',
          thumbnail: { source: 'https://upload.wikimedia.org/amarone.jpg' },
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Amarone' } },
        });
      }
      return new Response('', { status: 404 });
    };

    const block = await enrichMediaBlock({
      mediaQueries: [{ query: 'Amarone', caption: '북부 발폴리첼라 와인' }],
      videoQueries: [{ query: '아마로네 와인 소개', title: '아마로네 핵심 정리', reason: '건조 공법 비교' }],
      fetchFn: mockFetch,
    });

    expect(block?.type).toBe('media');
    expect(block?.items.length).toBe(2);
    expect(block?.items[0]?.thumbnailUrl).toBe('https://upload.wikimedia.org/amarone.jpg');
    expect(block?.items[1]?.kind).toBe('video');
    expect(block?.items[1]?.url).toContain('youtube.com/results');
  });

  it('streams SSE text deltas immediately and appends enriched media block in done event', async () => {
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(makeSampleInput()),
    });

    const mockFetch: typeof fetch = async () =>
      Response.json({
        title: 'Coffee',
        description: 'Brewed drink',
        thumbnail: { source: 'https://upload.wikimedia.org/coffee.jpg' },
        content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Coffee' } },
      });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      fetchFn: mockFetch,
      generateStream: async function* () {
        yield '커피가 식으면 혀가 산미를 ';
        yield '더 또렷하게 느껴요.\n';
        yield `${STREAM_JSON_DELIMITER}\n`;
        yield JSON.stringify({
          move: 'predict_before_reveal',
          inferredAudience: 'adult',
          blocks: [],
          mediaQueries: [{ query: 'Coffee' }],
          videoQueries: [{ query: '커피 산미 온도 차이', title: '온도별 커피 맛 비교' }],
          branchHooks: [
            { id: 'h1', label: '산미 vs 쓴맛 온도 변화', tease: '비교' },
            { id: 'h2', label: '카페에서 써먹는 한 마디', tease: '뽐내기' },
          ],
        });
      },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const body = await res.text();
    expect(body).toContain('event: text');
    expect(body).toContain('커피가 식으면');
    expect(body).not.toContain(`"delta":"${STREAM_JSON_DELIMITER}`);
    expect(body).toContain('event: done');
    expect(body).toContain('upload.wikimedia.org/coffee.jpg');
    expect(body).toContain('youtube.com/results');
  });

  it('skips duplicate media queries/URLs before fetching in enrichMediaBlock', async () => {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return Response.json({
        title: 'Amarone',
        description: 'Dry red wine',
        thumbnail: { source: 'https://upload.wikimedia.org/amarone.jpg' },
        content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Amarone' } },
      });
    };

    const skipped = await enrichMediaBlock({
      mediaQueries: [{ query: 'Amarone' }],
      videoQueries: [{ query: '아마로네 와인 소개', title: '아마로네 핵심 정리' }],
      excludeUrls: ['https://en.wikipedia.org/wiki/Amarone'],
      excludeTitles: ['Amarone', '아마로네 핵심 정리'],
      fetchFn: mockFetch,
    });
    expect(skipped).toBeNull();
    expect(fetchCalls).toBe(0);

    const urlDedup = await enrichMediaBlock({
      mediaQueries: [{ query: 'Valpolicella' }],
      videoQueries: [],
      excludeUrls: ['https://en.wikipedia.org/wiki/Amarone'],
      fetchFn: mockFetch,
    });
    expect(urlDedup).toBeNull();
    expect(fetchCalls).toBe(1);
  });

  it('persists turns to Blobs, loads server past interests, and serves gated /api/monitor', async () => {
    const memoryStore = new InMemoryBlobStore();
    const seenPrompts: string[] = [];
    const sharedProfile = { ...createInitialState('adult').profile, learnerId: 'lrn-shared-test' };

    const req1 = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          profile: sharedProfile,
          sessionId: 'sess-wine',
          userText: '아마로네 공법이 궁금해',
          routingHint: { tier: 'mid', move: 'co_plan', source: 'frontier_lookahead' },
        }),
      ),
    });

    const res1 = await handleAgentTurn(req1, {
      hasGatewayEnv: () => true,
      memoryStore,
      generateText: async (args) => {
        seenPrompts.push(args.systemInstruction ?? '');
        return JSON.stringify({
          move: 'co_plan',
          replyText: '아파시멘토 건조 공법이 핵심이에요.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '건조 기간 비교', tease: '대조' },
            { id: 'h2', label: '한 마디 정리', tease: '뽐내기' },
          ],
          memoryPatch: {
            addLexicon: [{ broadCategory: '와인', axis: '공법', term: '아파시멘토', meaning: '포도 건조 농축' }],
          },
        });
      },
    });
    expect(res1.status).toBe(200);

    const req2 = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          profile: sharedProfile,
          sessionId: 'sess-coffee',
          userText: '커피 내추럴 가공은 왜 과일향이 나?',
          session: {
            id: 'sess-coffee',
            title: '커피 내추럴 가공',
            createdAtIso: '2027-01-02T00:00:00.000Z',
            updatedAtIso: '2027-01-02T00:00:00.000Z',
            inferredAudience: 'adult',
            plan: null,
            messages: [],
          },
          routingHint: { tier: 'mid', move: 'co_plan', source: 'frontier_lookahead' },
        }),
      ),
    });

    const res2 = await handleAgentTurn(req2, {
      hasGatewayEnv: () => true,
      memoryStore,
      generateText: async (args) => {
        seenPrompts.push(args.systemInstruction ?? '');
        return JSON.stringify({
          move: 'co_plan',
          replyText: '아까 본 아마로네 건조 공법과 닮은 점이 있어요.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '워시드와 비교', tease: '대조' },
            { id: 'h2', label: '한 마디 정리', tease: '뽐내기' },
          ],
        });
      },
    });
    expect(res2.status).toBe(200);
    expect(seenPrompts[1]).toContain('아파시멘토');
    expect(seenPrompts[1]).toContain('Silent User Background');

    // Turn 2 of an ongoing unrelated session must NOT inject past background
    const req3 = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeSampleInput({
          profile: sharedProfile,
          sessionId: 'sess-art-ongoing',
          userText: '오늘 전시 다녀왔는데 색감이 따뜻했어요',
          session: {
            id: 'sess-art-ongoing',
            title: '미셸 들라크루아',
            createdAtIso: '2027-01-02T01:00:00.000Z',
            updatedAtIso: '2027-01-02T01:00:00.000Z',
            inferredAudience: 'adult',
            plan: null,
            messages: [
              { id: 'u1', role: 'user', text: '미셸 들라크루아 전시 궁금해', createdAtIso: '2027-01-02T01:00:00.000Z' },
              { id: 'a1', role: 'agent', text: '파리의 기억을 그리는 화가예요.', createdAtIso: '2027-01-02T01:00:01.000Z' },
            ],
          },
          routingHint: { tier: 'mid', move: 'contrast_cases', source: 'frontier_lookahead' },
        }),
      ),
    });
    const res3 = await handleAgentTurn(req3, {
      hasGatewayEnv: () => true,
      memoryStore,
      generateText: async (args) => {
        seenPrompts.push(args.systemInstruction ?? '');
        return JSON.stringify({
          move: 'contrast_cases',
          replyText: '노란 가스등 색감이 온기를 더해줘요.',
          blocks: [],
          branchHooks: [
            { id: 'h1', label: '빛 표현 비교', tease: '대조' },
            { id: 'h2', label: '한 마디 정리', tease: '뽐내기' },
          ],
        });
      },
    });
    expect(res3.status).toBe(200);
    expect(seenPrompts[2]).not.toContain('Silent User Background');
    expect(seenPrompts[2]).not.toContain('아파시멘토');

    // Monitor fail-closed checks
    const unconfigured = await handleMonitorRequest(new Request('http://localhost/api/monitor'), {
      monitorKey: '',
      memoryStore,
    });
    expect(unconfigured.status).toBe(503);

    const unauthorized = await handleMonitorRequest(
      new Request('http://localhost/api/monitor', {
        headers: { Authorization: 'Bearer wrong-key' },
      }),
      { monitorKey: 'secret-monitor-key', memoryStore },
    );
    expect(unauthorized.status).toBe(401);

    const listRes = await handleMonitorRequest(
      new Request('http://localhost/api/monitor?limit=10', {
        headers: { Authorization: 'Bearer secret-monitor-key' },
      }),
      { monitorKey: 'secret-monitor-key', memoryStore },
    );
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { total: number; sessions: { key: string; title: string }[] };
    expect(listData.total).toBe(3);

    const targetKey = listData.sessions[0]!.key;
    const detailRes = await handleMonitorRequest(
      new Request(`http://localhost/api/monitor?key=${encodeURIComponent(targetKey)}`, {
        headers: { 'x-monitor-key': 'secret-monitor-key' },
      }),
      { monitorKey: 'secret-monitor-key', memoryStore },
    );
    expect(detailRes.status).toBe(200);
    const detailData = (await detailRes.json()) as {
      session: { turns: { userText: string }[] };
      pastInterests: { keyTerms: string[] }[];
    };
    expect(detailData.session.turns.length).toBe(1);
    expect(detailData.pastInterests.some((p) => p.keyTerms.includes('아파시멘토'))).toBe(true);
  });

  it('prevents raw JSON leak in SSE stream when model omits closing >>> from <<<JSON>>>', async () => {
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(makeSampleInput()),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      generateStream: async function* () {
        yield '들라크루아의 겨울은 기억의 온도를 ';
        yield '높이는 장치입니다.\n<<<JS';
        yield 'ON { "move": "contrast_cases", "inferredAudience": "adult", ';
        yield '"blocks": [{"type":"contrast","title":"화풍 비교","items":["들라크루아","인상파"],"rows":[{"dimension":"주제","values":["기억","현상"]}],"keyTakeaway":"노스탤지어의 힘"}], ';
        yield '"branchHooks": [{"id":"h1","label":"나이브 아트 거장들","tease":"비교"},{"id":"h2","label":"한 마디 뽐내기","tease":"정리"}] }';
      },
    });

    expect(res.status).toBe(200);
    const body = await res.text();
    type DonePayload = { replyText: string; blocks: { type: string }[]; branchHooks: { label: string }[] };
    const textDeltas: string[] = [];
    let donePayload: DonePayload | undefined;

    for (const chunk of body.split('\n\n')) {
      const lines = chunk.split('\n');
      let event = '';
      let data = '';
      for (const line of lines) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      if (event === 'text') textDeltas.push((JSON.parse(data) as { delta: string }).delta);
      if (event === 'done') donePayload = JSON.parse(data) as DonePayload;
    }

    const streamedText = textDeltas.join('');
    expect(streamedText).not.toContain('<<<JSON');
    expect(streamedText).not.toContain('{');
    const resolvedDone = donePayload as DonePayload;
    expect(resolvedDone.replyText).toBe('들라크루아의 겨울은 기억의 온도를 높이는 장치입니다.');
    expect(resolvedDone.blocks.some((b) => b.type === 'contrast')).toBe(true);
    expect(resolvedDone.branchHooks[0]?.label).toBe('나이브 아트 거장들');
  });
});
