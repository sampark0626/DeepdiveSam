import { describe, expect, it } from 'vitest';
import {
  createInitialState,
  type AgentTurnInput,
} from '../../../src/agent-core/index.ts';
import { handleAgentTurn, type MultimodalPart } from '../agent-turn.mts';

function makeSampleInput(withImage = false): AgentTurnInput {
  const base = createInitialState('adult');
  return {
    sessionId: 'sess-1',
    userText: '왜 커피는 식으면 더 시게 느껴질까?',
    image: withImage
      ? {
          name: 'coffee.jpg',
          mimeType: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,AAAA',
        }
      : undefined,
    targetMove: 'co_plan',
    profile: base.profile,
    session: {
      id: 'sess-1',
      title: '왜 커피는 식으면 더 시게 느껴질까?',
      createdAtIso: '2027-01-01T00:00:00.000Z',
      updatedAtIso: '2027-01-01T00:00:00.000Z',
      agePresetAtStart: 'adult',
      plan: null,
      messages: [],
    },
    systemPrompt: 'test system prompt',
  };
}

describe('netlify/functions/agent-turn.mts', () => {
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

  it('returns normalized JSON and forwards multimodal inlineData when image is attached', async () => {
    let capturedParts: MultimodalPart[] = [];
    const req = new Request('http://localhost/api/agent-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeSampleInput(true)),
    });

    const res = await handleAgentTurn(req, {
      hasGatewayEnv: () => true,
      model: 'gemini-3-flash-preview',
      generateJson: async ({ parts }) => {
        capturedParts = parts;
        return JSON.stringify({
          move: 'co_plan',
          replyText: '커피 온도와 혀의 미각 수용체 반응에서 아주 흥미로운 반전이 숨어 있습니다.',
          blocks: [
            {
              type: 'co_plan',
              question: '어느 각도부터 파볼까요?',
              options: [
                { id: 'a1', label: '혀의 온도 감각 원리', hook: '3초 직관 퀴즈로 시작' },
                { id: 'a2', label: '로스팅별 산미 비교', hook: '약배전 vs 강배전 대조' },
              ],
            },
          ],
          branchHooks: [
            { id: 'h1', label: '뜨거울 때와 식었을 때 차이', tease: '원리' },
            { id: 'h2', label: '카페에서 바로 써먹는 한 마디', tease: '뽐내기' },
          ],
          memoryPatch: {
            addNodes: [{ id: 'n1', label: '온도와 산미 지각', summary: '식을수록 산미가 선명해짐', kind: 'spark' }],
          },
        });
      },
    });

    expect(res.status).toBe(200);
    expect(capturedParts.some((p) => p.inlineData?.mimeType === 'image/jpeg')).toBe(true);

    const data = (await res.json()) as {
      move: string;
      replyText: string;
      _meta: { model: string };
    };
    expect(data.move).toBe('co_plan');
    expect(data.replyText).toContain('커피 온도');
    expect(data._meta.model).toBe('gemini-3-flash-preview');
  });
});
