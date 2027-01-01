import type {
  AgentTurnOutput,
  AudienceLevel,
  BranchHook,
  InteractiveBlock,
  MemoryPatch,
  ModelTier,
  PedagogicalMove,
} from './types.ts';

const VALID_MOVES = new Set<PedagogicalMove>([
  'co_plan',
  'predict_before_reveal',
  'contrast_cases',
  'lexicon_extract',
  'judgment_calibration',
  'brag_card',
  're_ignite',
]);

const VALID_TIERS = new Set<ModelTier>(['lite', 'mid', 'frontier']);

export function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function asTier(val: unknown): ModelTier | undefined {
  return typeof val === 'string' && VALID_TIERS.has(val as ModelTier)
    ? (val as ModelTier)
    : undefined;
}

function asMove(val: unknown): PedagogicalMove | undefined {
  return typeof val === 'string' && VALID_MOVES.has(val as PedagogicalMove)
    ? (val as PedagogicalMove)
    : undefined;
}

function normalizeBlock(raw: unknown, audience: AudienceLevel): InteractiveBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;

  if (type === 'co_plan' && Array.isArray(obj.options)) {
    const options = obj.options
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o, idx) => ({
        id: asString(o.id, `opt-${idx + 1}`),
        label: asString(o.label, `탐구 방향 ${idx + 1}`),
        hook: asString(o.hook, '가볍게 이어서 탐구'),
        recommendedTier: asTier(o.recommendedTier),
        recommendedMove: asMove(o.recommendedMove),
      }))
      .slice(0, 3);
    if (options.length === 0) return null;
    return {
      type: 'co_plan',
      question: asString(obj.question, '어느 각도부터 파고들어 볼까요?'),
      options,
    };
  }

  if (type === 'predict' && Array.isArray(obj.options)) {
    const options = obj.options
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o, idx) => ({
        id: asString(o.id, `p-${idx + 1}`),
        label: asString(o.label, `선택지 ${idx + 1}`),
      }))
      .slice(0, 4);
    if (options.length < 2) return null;
    const correctOptionId = asString(obj.correctOptionId, options[0].id);
    return {
      type: 'predict',
      prompt: asString(obj.prompt, '3초만 직관으로 찍어보세요'),
      options,
      correctOptionId: options.some((o) => o.id === correctOptionId)
        ? correctOptionId
        : options[0].id,
      twistExplanation: asString(obj.twistExplanation, '직관과 다른 핵심 원리가 숨어 있습니다.'),
    };
  }

  if (type === 'contrast' && Array.isArray(obj.items) && Array.isArray(obj.rows)) {
    const items = obj.items.map((x) => asString(x)).filter(Boolean).slice(0, 3);
    const rows = obj.rows
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r) => ({
        dimension: asString(r.dimension, '비교 축'),
        values: Array.isArray(r.values)
          ? r.values.map((v) => asString(v, '-')).slice(0, items.length)
          : [],
      }))
      .filter((r) => r.values.length > 0);
    if (items.length < 2 || rows.length === 0) return null;
    return {
      type: 'contrast',
      title: asString(obj.title, '핵심 대조표'),
      items,
      rows,
      keyTakeaway: asString(obj.keyTakeaway, '비슷한 대상을 나란히 비교하면 핵심 차이가 보입니다.'),
    };
  }

  if (type === 'lexicon' && Array.isArray(obj.entries)) {
    const entries = obj.entries
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .map((e) => ({
        broadCategory: asString(e.broadCategory, '관찰'),
        axis: asString(e.axis, '핵심 기준'),
        term: asString(e.term),
        meaning: asString(e.meaning),
      }))
      .filter((e) => e.term && e.meaning)
      .slice(0, 3);
    if (entries.length === 0) return null;
    return { type: 'lexicon', entries };
  }

  if (type === 'calibration') {
    return {
      type: 'calibration',
      prompt: asString(obj.prompt, '내 생각을 먼저 한 줄 남겨 보세요'),
      placeholder: asString(obj.placeholder, '예: 내가 주목한 포인트 한 줄'),
      benchmark: asString(obj.benchmark, '전문가 기준과 비교해 보면 관찰 축이 더 선명해집니다.'),
    };
  }

  if (type === 'brag') {
    const isChild = audience === 'child';
    const mode =
      obj.mode === 'reverse_quiz' || obj.mode === 'flex_line'
        ? obj.mode
        : isChild
          ? 'reverse_quiz'
          : 'flex_line';
    const script = asString(obj.script);
    if (!script) return null;
    return {
      type: 'brag',
      mode,
      headline: asString(
        obj.headline,
        mode === 'reverse_quiz'
          ? '가족·친구한테 바로 내볼 반전 퀴즈'
          : '대화에서 자연스럽게 꺼내는 한 마디',
      ),
      script,
      answerReveal: asString(obj.answerReveal) || undefined,
    };
  }

  return null;
}

function normalizeMemoryPatch(raw: unknown, topicTitle: string): MemoryPatch {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const patch: MemoryPatch = {};

  if (obj.planUpdate && typeof obj.planUpdate === 'object') {
    const p = obj.planUpdate as Record<string, unknown>;
    if (Array.isArray(p.steps) && p.steps.length > 0) {
      patch.planUpdate = {
        topicTitle: asString(p.topicTitle, topicTitle),
        focusAngle: asString(p.focusAngle, '맞춤 탐구 진행 중'),
        steps: p.steps
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .map((s, idx) => ({
            id: asString(s.id, `step-${idx + 1}`),
            label: asString(s.label, `단계 ${idx + 1}`),
            status: (s.status === 'active' || s.status === 'done' || s.status === 'pending'
              ? s.status
              : 'pending') as 'pending' | 'active' | 'done',
          }))
          .slice(0, 4),
      };
    }
  }

  if (Array.isArray(obj.addNodes)) {
    const nodes = obj.addNodes
      .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
      .map((n, idx) => ({
        id: asString(n.id, `node-${Date.now()}-${idx}`),
        label: asString(n.label),
        summary: asString(n.summary, '탐구 핵심 개념'),
        kind: (n.kind === 'spark' ||
        n.kind === 'concept' ||
        n.kind === 'contrast' ||
        n.kind === 'insight'
          ? n.kind
          : 'concept') as 'spark' | 'concept' | 'contrast' | 'insight',
      }))
      .filter((n) => Boolean(n.label));
    if (nodes.length > 0) patch.addNodes = nodes;
  }

  if (Array.isArray(obj.addEdges)) {
    const edges = obj.addEdges
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .map((e, idx) => ({
        id: asString(e.id, `edge-${Date.now()}-${idx}`),
        fromNodeId: asString(e.fromNodeId),
        toNodeId: asString(e.toNodeId),
        relation: asString(e.relation, '연결'),
      }))
      .filter((e) => e.fromNodeId && e.toNodeId);
    if (edges.length > 0) patch.addEdges = edges;
  }

  if (Array.isArray(obj.addLexicon)) {
    const entries = obj.addLexicon
      .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
      .map((l) => ({
        broadCategory: asString(l.broadCategory, '관찰'),
        axis: asString(l.axis, '구분 기준'),
        term: asString(l.term),
        meaning: asString(l.meaning),
      }))
      .filter((l) => l.term && l.meaning);
    if (entries.length > 0) patch.addLexicon = entries;
  }

  if (obj.addBragCard && typeof obj.addBragCard === 'object') {
    const b = obj.addBragCard as Record<string, unknown>;
    const script = asString(b.script);
    if (script) {
      patch.addBragCard = {
        mode: b.mode === 'reverse_quiz' ? 'reverse_quiz' : 'flex_line',
        headline: asString(b.headline, '한 마디 뽐내기'),
        script,
        answerReveal: asString(b.answerReveal) || undefined,
      };
    }
  }

  if (obj.scheduleReignition && typeof obj.scheduleReignition === 'object') {
    const r = obj.scheduleReignition as Record<string, unknown>;
    const prompt = asString(r.prompt);
    const days = typeof r.daysFromNow === 'number' && r.daysFromNow > 0 ? r.daysFromNow : 3;
    if (prompt) {
      patch.scheduleReignition = { prompt, daysFromNow: days };
    }
  }

  if (
    obj.preferredDeliverySignal === 'balanced' ||
    obj.preferredDeliverySignal === 'contrast' ||
    obj.preferredDeliverySignal === 'quiz' ||
    obj.preferredDeliverySignal === 'action'
  ) {
    patch.preferredDeliverySignal = obj.preferredDeliverySignal;
  }

  return patch;
}

export function normalizeAgentTurnOutput(
  raw: unknown,
  fallbackMove: PedagogicalMove,
  topicTitle: string,
  audience: AudienceLevel,
): AgentTurnOutput {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const move =
    typeof obj.move === 'string' && VALID_MOVES.has(obj.move as PedagogicalMove)
      ? (obj.move as PedagogicalMove)
      : fallbackMove;

  const replyText = asString(
    obj.replyText,
    `"${topicTitle}"에서 가장 흥미로운 지점부터 가볍게 파고들어 보시죠.`,
  );

  const blocks: InteractiveBlock[] = Array.isArray(obj.blocks)
    ? obj.blocks
        .map((b) => normalizeBlock(b, audience))
        .filter((b): b is InteractiveBlock => b !== null)
    : [];

  const rawHooks: BranchHook[] = Array.isArray(obj.branchHooks)
    ? obj.branchHooks
        .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
        .map((h, idx) => ({
          id: asString(h.id, `hook-${idx + 1}`),
          label: asString(h.label),
          tease: asString(h.tease, '다음 가지'),
          recommendedTier: asTier(h.recommendedTier),
          recommendedMove: asMove(h.recommendedMove),
        }))
        .filter((h) => Boolean(h.label))
        .slice(0, 3)
    : [];

  const branchHooks: BranchHook[] =
    rawHooks.length >= 2
      ? rawHooks
      : [
          ...rawHooks,
          {
            id: 'hook-fallback-1',
            label: '비슷한 사례와 나란히 비교해 보기',
            tease: '대조 안목',
            recommendedTier: 'mid' as const,
            recommendedMove: 'contrast_cases' as const,
          },
          {
            id: 'hook-fallback-2',
            label: '바로 써먹을 한 마디 뽐내기 정리',
            tease: '도감 저장',
            recommendedTier: 'lite' as const,
            recommendedMove: 'brag_card' as const,
          },
        ].slice(0, 2);

  const memoryPatch = normalizeMemoryPatch(obj.memoryPatch, topicTitle);

  return {
    move,
    replyText,
    blocks,
    branchHooks,
    memoryPatch,
  };
}
