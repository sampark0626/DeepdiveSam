import { timingSafeEqual } from 'node:crypto';
import type { Config, Context } from '@netlify/functions';
import {
  getMonitoredSession,
  listMonitoredSessions,
  type BlobStoreLike,
} from './memoryStore.ts';

export const config: Config = {
  path: '/api/monitor',
  method: 'GET',
};

function extractProvidedKey(req: Request): string {
  const auth = req.headers.get('authorization') ?? '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return (req.headers.get('x-monitor-key') ?? '').trim();
}

function keysMatch(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export async function handleMonitorRequest(
  req: Request,
  deps?: { monitorKey?: string; memoryStore?: BlobStoreLike },
): Promise<Response> {
  if (req.method !== 'GET') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const expectedKey = deps?.monitorKey ?? process.env.DEEPDIVE_MONITOR_KEY ?? '';
  if (!expectedKey) {
    return Response.json(
      { error: 'Monitoring key is not configured' },
      { status: 503 },
    );
  }

  const providedKey = extractProvidedKey(req);
  if (!keysMatch(expectedKey, providedKey)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(req.url);
  const keyParam = url.searchParams.get('key');

  try {
    if (keyParam) {
      if (!keyParam.startsWith('sessions/') || keyParam.includes('..') || !keyParam.endsWith('.json')) {
        return Response.json({ error: 'Invalid session key' }, { status: 400 });
      }
      const detail = await getMonitoredSession(keyParam, deps?.memoryStore);
      if (!detail) {
        return Response.json({ error: 'Session not found' }, { status: 404 });
      }
      return Response.json(detail);
    }

    const limitRaw = Number(url.searchParams.get('limit') ?? '20');
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.floor(limitRaw), 1), 50) : 20;
    const learnerId = url.searchParams.get('learnerId') ?? undefined;
    const sessions = await listMonitoredSessions({ limit, learnerId }, deps?.memoryStore);

    return Response.json({
      total: sessions.length,
      sessions,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Monitoring read error';
    return Response.json({ error: message }, { status: 500 });
  }
}

export default async (req: Request, _context: Context): Promise<Response> => {
  return handleMonitorRequest(req);
};
