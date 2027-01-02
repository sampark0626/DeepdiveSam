import { getStore } from '@netlify/blobs';
import type {
  AudienceLevel,
  InteractiveBlock,
  ModelTier,
  PastInterestSummary,
  PedagogicalMove,
  ReplyReference,
} from '../../src/agent-core/protocol/types.ts';

export interface BlobListEntry {
  key: string;
  etag: string;
}

export interface BlobStoreLike {
  get(key: string, options?: { type?: 'json' | 'text' }): Promise<unknown>;
  setJSON(
    key: string,
    value: unknown,
    options?: { metadata?: Record<string, unknown> },
  ): Promise<unknown>;
  list(options?: { prefix?: string }): Promise<{ blobs: BlobListEntry[] }>;
  getWithMetadata(
    key: string,
    options?: { type?: 'json' | 'text' },
  ): Promise<{ data: unknown; metadata?: Record<string, unknown>; etag?: string } | null>;
}

export interface MonitoredMediaSummary {
  kind: 'image' | 'video' | 'link';
  title: string;
  url: string;
  sourceLabel?: string;
}

export interface MonitoredTurnRecord {
  userText: string;
  replyTo?: ReplyReference;
  hasImage?: boolean;
  imageName?: string;
  videoFrameCount?: number;
  audioTranscribed?: boolean;
  agentReplyText: string;
  move: PedagogicalMove;
  model: string;
  tier: ModelTier;
  audience: AudienceLevel;
  latencyMs: number;
  mediaItems: MonitoredMediaSummary[];
  referencedMedia?: ReplyReference[];
  createdAtIso: string;
}

export interface SessionMonitorRecord {
  key: string;
  learnerId: string;
  sessionId: string;
  title: string;
  audience: AudienceLevel;
  createdAtIso: string;
  updatedAtIso: string;
  turnCount: number;
  avgLatencyMs: number;
  modelsUsed: string[];
  mediaCardCount: number;
  turns: MonitoredTurnRecord[];
}

export interface SessionMonitorSummary {
  key: string;
  learnerId: string;
  sessionId: string;
  title: string;
  audience: AudienceLevel;
  updatedAtIso: string;
  turnCount: number;
  avgLatencyMs: number;
  mediaCardCount: number;
  lastUserText: string;
  lastAgentPreview: string;
}

function getDefaultStore(): BlobStoreLike {
  const storeName =
    !process.env.CONTEXT || process.env.CONTEXT === 'production'
      ? 'deepdivesam-memory'
      : `deepdivesam-memory-${process.env.CONTEXT}`;
  return getStore({ name: storeName, consistency: 'strong' }) as unknown as BlobStoreLike;
}

export function sanitizeId(raw: string | undefined): string {
  const cleaned = (raw ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || 'anon';
}

function isSafeSessionKey(key: string): boolean {
  return key.startsWith('sessions/') && !key.includes('..') && key.endsWith('.json');
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Blob timeout')), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function extractMediaFromBlocks(blocks: InteractiveBlock[] | undefined): MonitoredMediaSummary[] {
  if (!blocks) return [];
  const items: MonitoredMediaSummary[] = [];
  for (const b of blocks) {
    if (b.type !== 'media') continue;
    for (const item of b.items) {
      items.push({
        kind: item.kind,
        title: item.title,
        url: item.url,
        ...(item.sourceLabel ? { sourceLabel: item.sourceLabel } : {}),
      });
    }
  }
  return items;
}

function dedupeTerms(list: string[], max = 4): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = trimmed
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ');
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

export function mergePastInterests(
  clientInterests: PastInterestSummary[] | undefined,
  serverInterests: PastInterestSummary[] | undefined,
  excludeSessionId?: string,
  limit = 8,
): PastInterestSummary[] {
  const bySession = new Map<string, PastInterestSummary>();
  for (const list of [serverInterests ?? [], clientInterests ?? []]) {
    for (const entry of list) {
      if (!entry?.sessionId || entry.sessionId === excludeSessionId) continue;
      const existing = bySession.get(entry.sessionId);
      if (!existing) {
        bySession.set(entry.sessionId, {
          ...entry,
          keyTerms: dedupeTerms(entry.keyTerms ?? [], 4),
          concepts: dedupeTerms(entry.concepts ?? [], 4),
        });
      } else {
        const mergedTerms = dedupeTerms([...existing.keyTerms, ...(entry.keyTerms ?? [])], 4);
        const mergedConcepts = dedupeTerms([...existing.concepts, ...(entry.concepts ?? [])], 4);
        const newer = entry.updatedAtIso >= existing.updatedAtIso ? entry : existing;
        bySession.set(entry.sessionId, {
          ...newer,
          keyTerms: mergedTerms,
          concepts: mergedConcepts,
        });
      }
    }
  }

  return Array.from(bySession.values())
    .sort((a, b) => (b.updatedAtIso > a.updatedAtIso ? 1 : b.updatedAtIso < a.updatedAtIso ? -1 : 0))
    .slice(0, limit);
}

export async function loadServerPastInterests(
  learnerId: string | undefined,
  store?: BlobStoreLike,
): Promise<PastInterestSummary[]> {
  if (!learnerId) return [];
  try {
    const activeStore = store ?? getDefaultStore();
    const key = `learners/${sanitizeId(learnerId)}/interests.json`;
    const data = await withTimeout(activeStore.get(key, { type: 'json' }), 1200);
    if (!Array.isArray(data)) return [];
    return data as PastInterestSummary[];
  } catch {
    return [];
  }
}

export async function persistTurnMemory(
  args: {
    learnerId?: string;
    sessionId: string;
    sessionTitle: string;
    userText: string;
    replyTo?: ReplyReference;
    hasImage?: boolean;
    imageName?: string;
    videoFrameCount?: number;
    audioTranscribed?: boolean;
    agentReplyText: string;
    move: PedagogicalMove;
    model: string;
    tier: ModelTier;
    audience: AudienceLevel;
    latencyMs: number;
    blocks?: InteractiveBlock[];
    referencedMedia?: ReplyReference[];
    keyTermsAdded?: string[];
    conceptsAdded?: string[];
    nowIso?: string;
  },
  store?: BlobStoreLike,
): Promise<void> {
  try {
    const activeStore = store ?? getDefaultStore();
    const safeLearnerId = sanitizeId(args.learnerId);
    const safeSessionId = sanitizeId(args.sessionId);
    const sessionKey = `sessions/${safeLearnerId}/${safeSessionId}.json`;
    const nowIso = args.nowIso ?? new Date().toISOString();
    const mediaItems = extractMediaFromBlocks(args.blocks);

    const existingRaw = await activeStore.get(sessionKey, { type: 'json' });
    const existing =
      existingRaw && typeof existingRaw === 'object'
        ? (existingRaw as SessionMonitorRecord)
        : null;

    const turnRecord: MonitoredTurnRecord = {
      userText: args.userText,
      ...(args.replyTo ? { replyTo: args.replyTo } : {}),
      ...(args.hasImage ? { hasImage: true, imageName: args.imageName } : {}),
      ...(args.videoFrameCount ? { videoFrameCount: args.videoFrameCount } : {}),
      ...(args.audioTranscribed ? { audioTranscribed: true } : {}),
      agentReplyText: args.agentReplyText,
      move: args.move,
      model: args.model,
      tier: args.tier,
      audience: args.audience,
      latencyMs: args.latencyMs,
      mediaItems,
      ...(args.referencedMedia?.length ? { referencedMedia: args.referencedMedia } : {}),
      createdAtIso: nowIso,
    };

    const turns = [...(existing?.turns ?? []), turnRecord].slice(-60);
    const totalLatency = turns.reduce((sum, t) => sum + (t.latencyMs || 0), 0);
    const avgLatencyMs = turns.length > 0 ? Math.round(totalLatency / turns.length) : 0;
    const mediaCardCount = turns.reduce((sum, t) => sum + (t.mediaItems?.length ?? 0), 0);
    const modelsUsed = Array.from(
      new Set([...(existing?.modelsUsed ?? []), args.model].filter(Boolean)),
    );

    const record: SessionMonitorRecord = {
      key: sessionKey,
      learnerId: safeLearnerId,
      sessionId: safeSessionId,
      title: args.sessionTitle || existing?.title || args.userText.slice(0, 36),
      audience: args.audience,
      createdAtIso: existing?.createdAtIso ?? nowIso,
      updatedAtIso: nowIso,
      turnCount: turns.length,
      avgLatencyMs,
      modelsUsed,
      mediaCardCount,
      turns,
    };

    await activeStore.setJSON(sessionKey, record, {
      metadata: {
        learnerId: safeLearnerId,
        sessionId: safeSessionId,
        title: record.title.slice(0, 60),
        audience: record.audience,
        turnCount: record.turnCount,
        avgLatencyMs: record.avgLatencyMs,
        mediaCardCount: record.mediaCardCount,
        updatedAtIso: record.updatedAtIso,
        lastUserText: args.userText.slice(0, 100),
        lastAgentPreview: args.agentReplyText.slice(0, 120),
      },
    });

    const interestsKey = `learners/${safeLearnerId}/interests.json`;
    const existingInterestsRaw = await activeStore.get(interestsKey, { type: 'json' });
    const existingInterests = Array.isArray(existingInterestsRaw)
      ? (existingInterestsRaw as PastInterestSummary[])
      : [];
    const currentEntry: PastInterestSummary = {
      sessionId: safeSessionId,
      title: record.title,
      updatedAtIso: nowIso,
      audience: args.audience,
      keyTerms: dedupeTerms(args.keyTermsAdded ?? [], 4),
      concepts: dedupeTerms(args.conceptsAdded ?? [], 4),
    };
    const mergedInterests = mergePastInterests([currentEntry], existingInterests, undefined, 20);
    await activeStore.setJSON(interestsKey, mergedInterests);
  } catch {
    // Non-fatal: never let Blobs persistence failure break chat UX
  }
}

export async function listMonitoredSessions(
  options?: { limit?: number; learnerId?: string },
  store?: BlobStoreLike,
): Promise<SessionMonitorSummary[]> {
  const activeStore = store ?? getDefaultStore();
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 50);
  const prefix = options?.learnerId
    ? `sessions/${sanitizeId(options.learnerId)}/`
    : 'sessions/';

  const { blobs } = await activeStore.list({ prefix });
  const summaries: SessionMonitorSummary[] = [];

  for (const blob of blobs.slice(0, 100)) {
    const entry = await activeStore.getWithMetadata(blob.key, { type: 'json' });
    if (entry === null) continue;
    const meta = entry.metadata;
    const rec =
      entry.data && typeof entry.data === 'object'
        ? (entry.data as SessionMonitorRecord)
        : null;
    const lastTurn = rec?.turns?.[rec.turns.length - 1];

    summaries.push({
      key: blob.key,
      learnerId: String(meta?.learnerId ?? rec?.learnerId ?? 'anon'),
      sessionId: String(meta?.sessionId ?? rec?.sessionId ?? ''),
      title: String(meta?.title ?? rec?.title ?? ''),
      audience: (meta?.audience ?? rec?.audience ?? 'adult') as AudienceLevel,
      updatedAtIso: String(meta?.updatedAtIso ?? rec?.updatedAtIso ?? ''),
      turnCount: Number(meta?.turnCount ?? rec?.turnCount ?? 0),
      avgLatencyMs: Number(meta?.avgLatencyMs ?? rec?.avgLatencyMs ?? 0),
      mediaCardCount: Number(meta?.mediaCardCount ?? rec?.mediaCardCount ?? 0),
      lastUserText: String(meta?.lastUserText ?? lastTurn?.userText ?? ''),
      lastAgentPreview: String(meta?.lastAgentPreview ?? lastTurn?.agentReplyText ?? ''),
    });
  }

  return summaries
    .sort((a, b) => (b.updatedAtIso > a.updatedAtIso ? 1 : b.updatedAtIso < a.updatedAtIso ? -1 : 0))
    .slice(0, limit);
}

export async function getMonitoredSession(
  key: string,
  store?: BlobStoreLike,
): Promise<{ session: SessionMonitorRecord; pastInterests: PastInterestSummary[] } | null> {
  if (!isSafeSessionKey(key)) return null;
  const activeStore = store ?? getDefaultStore();
  const data = await activeStore.get(key, { type: 'json' });
  if (!data || typeof data !== 'object') return null;

  const session = data as SessionMonitorRecord;
  const interestsKey = `learners/${sanitizeId(session.learnerId)}/interests.json`;
  const interestsRaw = await activeStore.get(interestsKey, { type: 'json' });
  const pastInterests = Array.isArray(interestsRaw)
    ? (interestsRaw as PastInterestSummary[])
    : [];

  return { session, pastInterests };
}
