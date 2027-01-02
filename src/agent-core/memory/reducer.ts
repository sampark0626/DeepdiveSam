import type {
  AgentWorkspaceState,
  AudienceLevel,
  DeepDiveSession,
  MemoryPatch,
  PastInterestSummary,
} from '../protocol/types.ts';

export function generateLearnerId(): string {
  return `lrn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createInitialState(defaultAudience: AudienceLevel = 'adult'): AgentWorkspaceState {
  return {
    profile: {
      learnerId: generateLearnerId(),
      defaultAudience,
      inferredDepth: 'explorer',
      preferredDelivery: 'balanced',
      streakDays: 0,
      totalMicroDives: 0,
      lastActiveDate: null,
    },
    sessions: [],
    activeSessionId: null,
    nodes: [],
    edges: [],
    lexicon: [],
    bragCards: [],
    reignitionQueue: [],
  };
}

export function extractPastInterests(
  state: AgentWorkspaceState,
  excludeSessionId?: string,
  limit = 8,
): PastInterestSummary[] {
  return [...state.sessions]
    .filter((s) => s.id !== excludeSessionId)
    .sort((a, b) => (b.updatedAtIso > a.updatedAtIso ? 1 : b.updatedAtIso < a.updatedAtIso ? -1 : 0))
    .slice(0, limit)
    .map((s) => {
      const keyTerms = state.lexicon
        .filter((l) => l.sessionId === s.id)
        .map((l) => l.term)
        .slice(0, 4);
      const concepts = state.nodes
        .filter((n) => n.sessionId === s.id)
        .map((n) => n.label)
        .slice(0, 4);
      return {
        sessionId: s.id,
        title: s.title,
        updatedAtIso: s.updatedAtIso,
        audience: s.inferredAudience,
        keyTerms,
        concepts,
      };
    });
}

const GENERIC_TOPIC_WORDS = new Set([
  '상관관계',
  '이야기',
  '이유',
  '차이',
  '관계',
  '탐구',
  '기억',
  '가장',
  '어떻게',
  '무엇',
  '원리',
  '비교',
  '정리',
  '개념',
]);

function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function extractInterestKeywords(item: PastInterestSummary): string[] {
  const sources = [item.title, ...(item.keyTerms ?? []), ...(item.concepts ?? [])];
  const tokens = new Set<string>();
  for (const src of sources) {
    for (const raw of src.split(/[\s,.:;!?()'"/]+/)) {
      const cleaned = normalizeToken(raw);
      if (cleaned.length < 2) continue;
      if (GENERIC_TOPIC_WORDS.has(cleaned)) continue;
      tokens.add(cleaned);
    }
  }
  return Array.from(tokens);
}

/**
 * Deterministic harness gate preventing Sam from repeating or forcing unrelated
 * past conversation topics into every turn of a new thread.
 */
export function selectEligiblePastInterests(
  session: DeepDiveSession,
  userText: string,
  pastInterests: PastInterestSummary[],
): PastInterestSummary[] {
  if (pastInterests.length === 0) return [];

  const normUser = normalizeToken(userText);
  const explicitRecallCue =
    /(지난번|예전에|전에\s|내\s*관심사|다른\s*분야|연결해|비교해|연관)/.test(userText);
  const agentMessages = session.messages.filter((m) => m.role === 'agent');
  const agentTextCombined = normalizeToken(agentMessages.map((m) => m.text).join(' '));

  const eligible: PastInterestSummary[] = [];
  for (const item of pastInterests) {
    const keywords = extractInterestKeywords(item);
    const userMentionedItem = keywords.some((kw) => normUser.includes(kw));
    const alreadyMentionedByAgent =
      agentTextCombined.length > 0 && keywords.some((kw) => agentTextCombined.includes(kw));

    if (alreadyMentionedByAgent && !userMentionedItem) continue;
    if (agentMessages.length > 0 && !explicitRecallCue && !userMentionedItem) continue;

    eligible.push(item);
    if (eligible.length >= 3) break;
  }

  return eligible;
}

function toDateKey(iso: string): string {
  return iso.slice(0, 10);
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString();
}

function computeNextStreak(
  lastDate: string | null,
  todayDate: string,
  currentStreak: number,
): number {
  if (!lastDate) return 1;
  if (lastDate === todayDate) return Math.max(1, currentStreak);

  const prev = new Date(`${lastDate}T00:00:00Z`).getTime();
  const curr = new Date(`${todayDate}T00:00:00Z`).getTime();
  const diffDays = Math.round((curr - prev) / 86400000);
  if (diffDays === 1) return currentStreak + 1;
  return 1;
}

export function applyMemoryPatch(
  state: AgentWorkspaceState,
  sessionId: string,
  patch: MemoryPatch,
  nowIso: string,
): AgentWorkspaceState {
  const session = state.sessions.find((s) => s.id === sessionId);
  const topicTitle = session?.title ?? '새 탐구';
  const todayDate = toDateKey(nowIso);

  const nextTitle =
    patch.sessionTitleUpdate && patch.sessionTitleUpdate.trim()
      ? patch.sessionTitleUpdate.trim().slice(0, 36)
      : undefined;

  const nextSessions =
    patch.planUpdate || nextTitle
      ? state.sessions.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                title: nextTitle ?? s.title,
                plan: patch.planUpdate ?? s.plan,
                updatedAtIso: nowIso,
              }
            : s,
        )
      : state.sessions;

  const existingNodeIds = new Set(state.nodes.map((n) => n.id));
  const addedNodes = (patch.addNodes ?? [])
    .filter((n) => !existingNodeIds.has(n.id))
    .map((n) => ({
      ...n,
      sessionId,
      createdAtIso: nowIso,
    }));

  const existingEdgeIds = new Set(state.edges.map((e) => e.id));
  const addedEdges = (patch.addEdges ?? []).filter((e) => !existingEdgeIds.has(e.id));

  const existingTerms = new Set(
    state.lexicon.map((l) => `${l.topicTitle}::${l.term.toLowerCase()}`),
  );
  const addedLexicon = (patch.addLexicon ?? [])
    .filter((l) => !existingTerms.has(`${topicTitle}::${l.term.toLowerCase()}`))
    .map((l, idx) => ({
      ...l,
      id: `lex-${sessionId}-${state.lexicon.length + idx + 1}`,
      sessionId,
      topicTitle,
      createdAtIso: nowIso,
    }));

  const addedBragCards = patch.addBragCard
    ? [
        {
          ...patch.addBragCard,
          id: `brag-${sessionId}-${state.bragCards.length + 1}`,
          sessionId,
          topicTitle,
          createdAtIso: nowIso,
        },
      ]
    : [];

  const addedReignition = patch.scheduleReignition
    ? [
        {
          id: `reig-${sessionId}-${state.reignitionQueue.length + 1}`,
          sessionId,
          topicTitle,
          prompt: patch.scheduleReignition.prompt,
          dueAtIso: addDaysIso(nowIso, patch.scheduleReignition.daysFromNow),
          completed: false,
        },
      ]
    : [];

  const nextStreak = computeNextStreak(
    state.profile.lastActiveDate,
    todayDate,
    state.profile.streakDays,
  );

  return {
    ...state,
    profile: {
      ...state.profile,
      preferredDelivery: patch.preferredDeliverySignal ?? state.profile.preferredDelivery,
      streakDays: nextStreak,
      totalMicroDives: state.profile.totalMicroDives + 1,
      lastActiveDate: todayDate,
    },
    sessions: nextSessions,
    nodes: [...state.nodes, ...addedNodes],
    edges: [...state.edges, ...addedEdges],
    lexicon: [...state.lexicon, ...addedLexicon],
    bragCards: [...state.bragCards, ...addedBragCards],
    reignitionQueue: [...state.reignitionQueue, ...addedReignition],
  };
}

export function getDueReignitions(state: AgentWorkspaceState, nowIso: string) {
  const nowMs = new Date(nowIso).getTime();
  return state.reignitionQueue.filter(
    (item) => !item.completed && new Date(item.dueAtIso).getTime() <= nowMs,
  );
}
