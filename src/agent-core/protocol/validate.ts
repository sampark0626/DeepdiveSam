import type {
  AgentTurnOutput,
  AudienceLevel,
  BranchHook,
  InteractiveBlock,
  MemoryPatch,
  ModelTier,
  PedagogicalMove,
  ReplyReference,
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

export const STREAM_JSON_DELIMITER = '<<<JSON>>>';

export function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export function findStreamJsonBoundary(
  raw: string,
): { replyEnd: number; jsonStart: number } | null {
  const delimMatch = raw.match(/<{2,3}\s*json\s*>{0,3}/i);
  if (delimMatch && typeof delimMatch.index === 'number') {
    return {
      replyEnd: delimMatch.index,
      jsonStart: delimMatch.index + delimMatch[0].length,
    };
  }

  const fenceMatch = raw.match(/```json\s*(?=\{)/i);
  if (fenceMatch && typeof fenceMatch.index === 'number') {
    return {
      replyEnd: fenceMatch.index,
      jsonStart: fenceMatch.index,
    };
  }

  const bareJsonMatch = raw.match(
    /(?:^|\n)\s*(?=\{\s*"(?:move|inferredAudience|blocks|branchHooks|replyText)"\s*:)/,
  );
  if (bareJsonMatch && typeof bareJsonMatch.index === 'number') {
    return {
      replyEnd: bareJsonMatch.index,
      jsonStart: bareJsonMatch.index,
    };
  }

  return null;
}

export function extractFirstJsonObject(raw: string): string {
  const stripped = stripJsonFences(raw);
  const start = stripped.indexOf('{');
  if (start === -1) return stripped.trim();

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return stripped.slice(start, i + 1);
      }
    }
  }

  return stripped.trim();
}

export function splitStreamPayload(raw: string): { replyText: string; jsonPart: string } {
  const boundary = findStreamJsonBoundary(raw);
  if (boundary) {
    return {
      replyText: raw.slice(0, boundary.replyEnd).trim(),
      jsonPart: extractFirstJsonObject(raw.slice(boundary.jsonStart)),
    };
  }
  const stripped = stripJsonFences(raw);
  if (stripped.startsWith('{')) {
    return { replyText: '', jsonPart: extractFirstJsonObject(stripped) };
  }
  return { replyText: raw.trim(), jsonPart: '{}' };
}

export interface ExtractedMediaQueries {
  mediaQueries: { query: string; caption?: string }[];
  videoQueries: { query: string; title?: string; reason?: string }[];
}

export function extractMediaQueries(rawJsonObj: unknown): ExtractedMediaQueries {
  if (!rawJsonObj || typeof rawJsonObj !== 'object') {
    return { mediaQueries: [], videoQueries: [] };
  }
  const obj = rawJsonObj as Record<string, unknown>;

  const mediaQueries = Array.isArray(obj.mediaQueries)
    ? obj.mediaQueries
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m) => ({
          query: asString(m.query),
          caption: asString(m.caption) || undefined,
        }))
        .filter((m) => Boolean(m.query))
        .slice(0, 2)
    : [];

  const videoQueries = Array.isArray(obj.videoQueries)
    ? obj.videoQueries
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
        .map((v) => ({
          query: asString(v.query),
          title: asString(v.title) || undefined,
          reason: asString(v.reason) || undefined,
        }))
        .filter((v) => Boolean(v.query))
        .slice(0, 2)
    : [];

  return { mediaQueries, videoQueries };
}

export function extractReferencedMedia(
  rawJsonObj: unknown,
  allowedMedia: { title: string; url: string; sourceLabel?: string }[],
): ReplyReference[] {
  if (!rawJsonObj || typeof rawJsonObj !== 'object' || allowedMedia.length === 0) {
    return [];
  }
  const obj = rawJsonObj as Record<string, unknown>;
  if (!Array.isArray(obj.referencedMedia)) return [];

  const byUrl = new Map<string, { title: string; url: string; sourceLabel?: string }>();
  const byTitle = new Map<string, { title: string; url: string; sourceLabel?: string }>();
  for (const item of allowedMedia) {
    const normUrl = item.url.trim().toLowerCase();
    const normTitle = item.title.trim().toLowerCase();
    if (normUrl && !byUrl.has(normUrl)) byUrl.set(normUrl, item);
    if (normTitle && !byTitle.has(normTitle)) byTitle.set(normTitle, item);
  }

  const seenUrls = new Set<string>();
  const results: ReplyReference[] = [];

  for (const rawItem of obj.referencedMedia) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const entry = rawItem as Record<string, unknown>;
    const rawUrl = asString(entry.url).toLowerCase();
    const rawTitle = asString(entry.title).toLowerCase();
    const matched = (rawUrl ? byUrl.get(rawUrl) : undefined) ?? (rawTitle ? byTitle.get(rawTitle) : undefined);
    if (!matched) continue;
    const normMatchedUrl = matched.url.trim().toLowerCase();
    if (seenUrls.has(normMatchedUrl)) continue;
    seenUrls.add(normMatchedUrl);
    results.push({
      kind: 'media',
      title: matched.title,
      url: matched.url,
      ...(matched.sourceLabel ? { sourceLabel: matched.sourceLabel } : {}),
    });
    if (results.length >= 2) break;
  }

  return results;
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

  if (type === 'co_plan') {
    const rawOptions = Array.isArray(obj.options)
      ? obj.options
      : Array.isArray(obj.choices)
        ? obj.choices
        : [];
    const options = rawOptions
      .map((item, idx) => {
        if (typeof item === 'string') {
          const label = item.trim();
          return label ? { id: `opt-${idx + 1}`, label, hook: '' } : null;
        }
        if (!item || typeof item !== 'object') return null;
        const o = item as Record<string, unknown>;
        const label = asString(o.label) || asString(o.title) || asString(o.text);
        if (!label) return null;
        const hook =
          asString(o.hook) || asString(o.description) || asString(o.subtitle);
        return {
          id: asString(o.id, `opt-${idx + 1}`),
          label,
          hook,
          recommendedTier: asTier(o.recommendedTier),
          recommendedMove: asMove(o.recommendedMove),
        };
      })
      .filter((o): o is NonNullable<typeof o> => o !== null)
      .slice(0, 3);
    if (options.length < 2) return null;
    return {
      type: 'co_plan',
      question:
        asString(obj.question) ||
        asString(obj.prompt) ||
        '어느 각도부터 파고들어 볼까요?',
      options,
    };
  }

  if (type === 'predict') {
    const rawOptions = Array.isArray(obj.options)
      ? obj.options
      : Array.isArray(obj.choices)
        ? obj.choices
        : [];
    const options = rawOptions
      .map((item, idx) => {
        if (typeof item === 'string') {
          const label = item.trim();
          return label ? { id: `p-${idx + 1}`, label } : null;
        }
        if (!item || typeof item !== 'object') return null;
        const o = item as Record<string, unknown>;
        const label = asString(o.label) || asString(o.text) || asString(o.title);
        if (!label) return null;
        return {
          id: asString(o.id, `p-${idx + 1}`),
          label,
        };
      })
      .filter((o): o is NonNullable<typeof o> => o !== null)
      .slice(0, 4);

    const twistExplanation =
      asString(obj.twistExplanation) ||
      asString(obj.explanation) ||
      asString(obj.reveal) ||
      asString(obj.answerExplanation);

    if (options.length < 2 || !twistExplanation) return null;

    const correctOptionId =
      asString(obj.correctOptionId) ||
      asString(obj.correctId) ||
      asString(obj.answer) ||
      options[0].id;
    const resolvedCorrectId =
      options.find((o) => o.id === correctOptionId || o.label === correctOptionId)?.id ??
      options[0].id;

    return {
      type: 'predict',
      prompt:
        asString(obj.prompt) ||
        asString(obj.question) ||
        '3초만 직관으로 골라보세요',
      options,
      correctOptionId: resolvedCorrectId,
      twistExplanation,
    };
  }

  if (type === 'contrast' && Array.isArray(obj.items) && Array.isArray(obj.rows)) {
    const items = obj.items.map((x) => asString(x)).filter(Boolean).slice(0, 3);
    const rows = obj.rows
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r) => ({
        dimension: asString(r.dimension) || asString(r.label) || '비교 축',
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
      keyTakeaway:
        asString(obj.keyTakeaway) ||
        asString(obj.takeaway) ||
        '비슷한 대상을 나란히 비교하면 핵심 차이가 선명해집니다.',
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
    const benchmark = asString(obj.benchmark) || asString(obj.reference);
    if (!benchmark) return null;
    return {
      type: 'calibration',
      prompt: asString(obj.prompt) || asString(obj.question) || '내 생각을 먼저 한 줄 남겨 보세요',
      placeholder: asString(obj.placeholder, '예: 내가 주목한 포인트 한 줄'),
      benchmark,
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
    const script = asString(obj.script) || asString(obj.text) || asString(obj.line);
    if (!script) return null;
    return {
      type: 'brag',
      mode,
      headline:
        asString(obj.headline) ||
        asString(obj.title) ||
        (mode === 'reverse_quiz'
          ? '가족·친구한테 바로 내볼 반전 퀴즈'
          : '대화에서 자연스럽게 꺼내는 한 마디'),
      script,
      answerReveal: asString(obj.answerReveal) || undefined,
    };
  }

  if (type === 'media' && Array.isArray(obj.items)) {
    const items = obj.items
      .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
      .map((i) => {
        const url = asString(i.url);
        const title = asString(i.title);
        if (!url.startsWith('https://') || !title) return null;
        const kind =
          i.kind === 'image' || i.kind === 'video' || i.kind === 'link'
            ? (i.kind as 'image' | 'video' | 'link')
            : 'link';
        const thumbnailUrl = asString(i.thumbnailUrl);
        return {
          kind,
          title,
          subtitle: asString(i.subtitle) || undefined,
          url,
          thumbnailUrl: thumbnailUrl.startsWith('https://') ? thumbnailUrl : undefined,
          sourceLabel: asString(i.sourceLabel) || undefined,
          embedVideoId: asString(i.embedVideoId) || undefined,
        };
      })
      .filter((i): i is NonNullable<typeof i> => i !== null)
      .slice(0, 4);
    if (items.length === 0) return null;
    return {
      type: 'media',
      title: asString(obj.title, '함께 보면 좋은 자료'),
      items,
    };
  }

  return null;
}

function normalizeMemoryPatch(raw: unknown, topicTitle: string): MemoryPatch {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const patch: MemoryPatch = {};

  const titleUpdate = asString(obj.sessionTitleUpdate);
  if (titleUpdate) {
    patch.sessionTitleUpdate = titleUpdate.slice(0, 36);
  }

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
    const script = asString(b.script) || asString(b.text);
    if (script) {
      patch.addBragCard = {
        mode: b.mode === 'reverse_quiz' ? 'reverse_quiz' : 'flex_line',
        headline: asString(b.headline) || asString(b.title) || '한 마디 뽐내기',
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
          label: asString(h.label) || asString(h.title) || asString(h.text),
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
