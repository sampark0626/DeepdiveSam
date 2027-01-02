import type { MediaBlock, MediaItem } from '../../src/agent-core/protocol/types.ts';

interface WikiSummaryResponse {
  title?: string;
  extract?: string;
  description?: string;
  thumbnail?: { source?: string };
  content_urls?: { desktop?: { page?: string } };
}

interface WikiSearchResponse {
  query?: { search?: { title?: string }[] };
}

interface YouTubeSearchResponse {
  items?: {
    id?: { videoId?: string };
    snippet?: {
      title?: string;
      channelTitle?: string;
      thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
    };
  }[];
}

const WIKI_HEADERS = {
  'User-Agent': 'DeepdiveSam/1.0 (https://deepdivesam.netlify.app)',
  Accept: 'application/json',
};

async function fetchJsonWithTimeout<T>(
  fetchFn: typeof fetch,
  url: string,
  timeoutMs = 2500,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      headers: WIKI_HEADERS,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupWikipediaItem(
  fetchFn: typeof fetch,
  query: string,
  caption?: string,
): Promise<MediaItem | null> {
  const langs: ('ko' | 'en')[] = /[가-힣]/.test(query) ? ['ko', 'en'] : ['en', 'ko'];

  for (const lang of langs) {
    const directUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      query.replace(/\s+/g, '_'),
    )}`;
    let summary = await fetchJsonWithTimeout<WikiSummaryResponse>(fetchFn, directUrl);

    if (!summary?.content_urls?.desktop?.page) {
      const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        query,
      )}&srlimit=1&format=json`;
      const searchData = await fetchJsonWithTimeout<WikiSearchResponse>(fetchFn, searchUrl);
      const firstTitle = searchData?.query?.search?.[0]?.title;
      if (firstTitle) {
        const resolvedUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
          firstTitle.replace(/\s+/g, '_'),
        )}`;
        summary = await fetchJsonWithTimeout<WikiSummaryResponse>(fetchFn, resolvedUrl);
      }
    }

    const pageUrl = summary?.content_urls?.desktop?.page;
    const title = summary?.title;
    if (pageUrl && title && pageUrl.startsWith('https://')) {
      const thumb = summary?.thumbnail?.source;
      const validThumb = thumb && thumb.startsWith('https://') ? thumb : undefined;
      const subtitle =
        caption ||
        summary?.description ||
        (summary?.extract ? summary.extract.slice(0, 60).trim() : undefined);

      return {
        kind: validThumb ? 'image' : 'link',
        title,
        subtitle,
        url: pageUrl,
        thumbnailUrl: validThumb,
        sourceLabel: lang === 'ko' ? '위키백과' : 'Wikipedia',
      };
    }
  }

  return null;
}

async function lookupYouTubeItem(
  fetchFn: typeof fetch,
  item: { query: string; title?: string; reason?: string },
  youtubeApiKey?: string,
): Promise<MediaItem> {
  if (youtubeApiKey) {
    const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=${encodeURIComponent(
      item.query,
    )}&key=${encodeURIComponent(youtubeApiKey)}`;
    const data = await fetchJsonWithTimeout<YouTubeSearchResponse>(fetchFn, apiUrl, 2500);
    const first = data?.items?.[0];
    const videoId = first?.id?.videoId;
    if (videoId) {
      const thumb =
        first?.snippet?.thumbnails?.medium?.url ??
        first?.snippet?.thumbnails?.default?.url;
      return {
        kind: 'video',
        title: first?.snippet?.title || item.title || item.query,
        subtitle: item.reason || first?.snippet?.channelTitle || 'YouTube 영상',
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        thumbnailUrl: thumb && thumb.startsWith('https://') ? thumb : undefined,
        sourceLabel: 'YouTube',
        embedVideoId: videoId,
      };
    }
  }

  return {
    kind: 'video',
    title: item.title || `${item.query} 영상 보기`,
    subtitle: item.reason || 'YouTube에서 바로 찾아보기',
    url: `https://www.youtube.com/results?search_query=${encodeURIComponent(item.query)}`,
    sourceLabel: 'YouTube',
  };
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export async function enrichMediaBlock(args: {
  mediaQueries: { query: string; caption?: string }[];
  videoQueries: { query: string; title?: string; reason?: string }[];
  excludeUrls?: Iterable<string>;
  excludeTitles?: Iterable<string>;
  youtubeApiKey?: string;
  fetchFn?: typeof fetch;
}): Promise<MediaBlock | null> {
  const fetchFn = args.fetchFn ?? fetch;
  const excludedUrls = new Set<string>();
  const excludedTitles = new Set<string>();

  if (args.excludeUrls) {
    for (const u of args.excludeUrls) {
      const k = normalizeKey(u);
      if (k) excludedUrls.add(k);
    }
  }
  if (args.excludeTitles) {
    for (const t of args.excludeTitles) {
      const k = normalizeKey(t);
      if (k) excludedTitles.add(k);
    }
  }

  const tasks: Promise<MediaItem | null>[] = [];

  for (const mq of args.mediaQueries.slice(0, 2)) {
    const queryKey = normalizeKey(mq.query);
    if (!queryKey || excludedTitles.has(queryKey)) continue;
    tasks.push(lookupWikipediaItem(fetchFn, mq.query, mq.caption));
  }
  for (const vq of args.videoQueries.slice(0, 2)) {
    const queryKey = normalizeKey(vq.query);
    const titleKey = vq.title ? normalizeKey(vq.title) : '';
    if (!queryKey || excludedTitles.has(queryKey) || (titleKey && excludedTitles.has(titleKey))) {
      continue;
    }
    tasks.push(lookupYouTubeItem(fetchFn, vq, args.youtubeApiKey));
  }

  if (tasks.length === 0) return null;

  const settled = await Promise.all(tasks);
  const seenUrls = new Set<string>(excludedUrls);
  const seenTitles = new Set<string>(excludedTitles);
  const items: MediaItem[] = [];

  for (const entry of settled) {
    if (!entry) continue;
    const urlKey = normalizeKey(entry.url);
    const titleKey = normalizeKey(entry.title);
    if (seenUrls.has(urlKey) || (titleKey && seenTitles.has(titleKey))) continue;
    seenUrls.add(urlKey);
    if (titleKey) seenTitles.add(titleKey);
    items.push(entry);
    if (items.length >= 4) break;
  }

  if (items.length === 0) return null;
  return {
    type: 'media',
    title: '함께 보면 좋은 사진 · 영상 · 자료',
    items,
  };
}
