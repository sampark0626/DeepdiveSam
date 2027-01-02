import { GoogleGenAI } from '@google/genai';
import type { Config, Context } from '@netlify/functions';
import { selectEligiblePastInterests } from '../../src/agent-core/memory/reducer.ts';
import { buildAgentSystemPrompt } from '../../src/agent-core/pedagogy/policy.ts';
import type {
  AgentTurnInput,
  AgentTurnResponseWithMeta,
  AudienceLevel,
  DeepDiveSession,
  ModelTier,
  PastInterestSummary,
  RoutingDecision,
} from '../../src/agent-core/protocol/types.ts';
import {
  extractMediaQueries,
  extractReferencedMedia,
  normalizeAgentTurnOutput,
  splitStreamPayload,
  STREAM_JSON_DELIMITER,
  stripJsonFences,
} from '../../src/agent-core/protocol/validate.ts';
import {
  buildCascadeExtractPrompt,
  buildMicroRouterPrompt,
  parseMicroRouterDecision,
  resolveModelForTier,
} from '../../src/agent-core/routing/router.ts';
import { enrichMediaBlock } from './mediaEnricher.ts';
import {
  loadServerPastInterests,
  mergePastInterests,
  persistTurnMemory,
  type BlobStoreLike,
} from './memoryStore.ts';

export const config: Config = {
  path: '/api/agent-turn',
  method: 'POST',
  rateLimit: {
    action: 'rate_limit',
    aggregateBy: ['ip', 'domain'],
    windowSize: 60,
    windowLimit: 20,
  },
};

export interface MultimodalPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface GenerateTextArgs {
  model: string;
  tier: ModelTier;
  systemInstruction?: string;
  parts: MultimodalPart[];
  jsonMode: boolean;
}

export interface AgentTurnDeps {
  hasGatewayEnv?: () => boolean;
  modelOverrides?: Partial<Record<ModelTier, string>>;
  youtubeApiKey?: string;
  fetchFn?: typeof fetch;
  memoryStore?: BlobStoreLike;
  generateText?: (args: GenerateTextArgs) => Promise<string>;
  generateStream?: (args: GenerateTextArgs) => AsyncIterable<string>;
}

const IMAGE_DATA_URL_REGEX = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/;
const AUDIO_DATA_URL_REGEX = /^data:(audio\/[a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,(.+)$/;
const VALID_AUDIENCES = new Set<AudienceLevel>(['child', 'teen', 'adult']);

function parseInlinePart(dataUrl: string | undefined, regex: RegExp): MultimodalPart | null {
  if (!dataUrl) return null;
  const match = dataUrl.match(regex);
  if (!match) return null;
  return { inlineData: { mimeType: match[1], data: match[2] } };
}

function extractShownMedia(
  session: DeepDiveSession | undefined,
): { title: string; url: string; sourceLabel?: string }[] {
  if (!session?.messages) return [];
  const seen = new Set<string>();
  const items: { title: string; url: string; sourceLabel?: string }[] = [];
  for (const msg of session.messages) {
    for (const block of msg.blocks ?? []) {
      if (block.type !== 'media') continue;
      for (const item of block.items) {
        const key = item.url.trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        items.push({
          title: item.title,
          url: item.url,
          ...(item.sourceLabel ? { sourceLabel: item.sourceLabel } : {}),
        });
      }
    }
  }
  return items;
}

function buildConversationSummary(body: AgentTurnInput): string {
  return (body.session?.messages ?? [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'User' : 'Mentor'}: ${m.text}`)
    .join('\n');
}

function buildMainUserParts(
  body: AgentTurnInput,
  effectiveUserText: string,
  options?: {
    includeImage?: boolean;
    extractedContextLabel?: string;
    extractedContextText?: string;
  },
): MultimodalPart[] {
  const recentHistory = buildConversationSummary(body);
  const quotedSection = body.replyTo
    ? [
        '[Quoted Media Target]',
        `- Title: ${body.replyTo.title}`,
        body.replyTo.url ? `- URL: ${body.replyTo.url}` : '',
        body.replyTo.snippet ? `- Snippet: ${body.replyTo.snippet}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';
  const promptText = [
    recentHistory ? `[Recent Conversation]\n${recentHistory}\n` : '',
    quotedSection ? `${quotedSection}\n` : '',
    options?.extractedContextText
      ? `[${options.extractedContextLabel ?? 'Stage 1 Observation'}]\n${options.extractedContextText}\n`
      : '',
    `[Current User Input]\n${effectiveUserText}`,
    body.selectedOptionId ? `\n[Selected Option ID]: ${body.selectedOptionId}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const parts: MultimodalPart[] = [{ text: promptText }];
  if (options?.includeImage) {
    const imgPart = parseInlinePart(body.image?.dataUrl, IMAGE_DATA_URL_REGEX);
    if (imgPart) parts.push(imgPart);
  }
  return parts;
}

async function defaultGenerateText(args: GenerateTextArgs): Promise<string> {
  const ai = new GoogleGenAI({});
  const thinkingBudget = args.tier === 'frontier' ? 512 : 0;
  const controller = new AbortController();
  const timeoutMs = args.tier === 'frontier' ? 18000 : 12000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await ai.models.generateContent({
      model: args.model,
      contents: [{ role: 'user', parts: args.parts }],
      config: {
        ...(args.systemInstruction ? { systemInstruction: args.systemInstruction } : {}),
        ...(args.jsonMode ? { responseMimeType: 'application/json' } : {}),
        thinkingConfig: { thinkingBudget },
        temperature: args.jsonMode ? 0.5 : 0.4,
        abortSignal: controller.signal,
      },
    });
    return response.text ?? (args.jsonMode ? '{}' : '');
  } finally {
    clearTimeout(timer);
  }
}

async function* defaultGenerateStream(args: GenerateTextArgs): AsyncIterable<string> {
  const ai = new GoogleGenAI({});
  const thinkingBudget = args.tier === 'frontier' ? 512 : 0;
  const controller = new AbortController();
  const timeoutMs = args.tier === 'frontier' ? 22000 : 16000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const stream = await ai.models.generateContentStream({
      model: args.model,
      contents: [{ role: 'user', parts: args.parts }],
      config: {
        ...(args.systemInstruction ? { systemInstruction: args.systemInstruction } : {}),
        thinkingConfig: { thinkingBudget },
        temperature: 0.6,
        abortSignal: controller.signal,
      },
    });
    for await (const chunk of stream) {
      if (chunk.text) yield chunk.text;
    }
  } finally {
    clearTimeout(timer);
  }
}

function makeSseLine(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

async function finalizeTurnPayload(args: {
  body: AgentTurnInput;
  effectiveUserText: string;
  replyTextOverride?: string;
  parsedJson: unknown;
  decision: RoutingDecision;
  shownMedia: { title: string; url: string; sourceLabel?: string }[];
  transcript?: string;
  youtubeApiKey?: string;
  fetchFn?: typeof fetch;
}): Promise<AgentTurnResponseWithMeta> {
  const jsonObj =
    args.parsedJson && typeof args.parsedJson === 'object'
      ? (args.parsedJson as Record<string, unknown>)
      : {};

  const inferredAudience: AudienceLevel =
    typeof jsonObj.inferredAudience === 'string' &&
    VALID_AUDIENCES.has(jsonObj.inferredAudience as AudienceLevel)
      ? (jsonObj.inferredAudience as AudienceLevel)
      : args.decision.inferredAudience;

  const finalDecision: RoutingDecision = {
    ...args.decision,
    inferredAudience,
  };

  const normalized = normalizeAgentTurnOutput(
    {
      ...jsonObj,
      ...(args.replyTextOverride ? { replyText: args.replyTextOverride } : {}),
    },
    finalDecision.recommendedMove ?? args.body.targetMove,
    args.body.session.title || args.effectiveUserText,
    inferredAudience,
  );

  const { mediaQueries, videoQueries } = extractMediaQueries(jsonObj);
  const referencedMedia = extractReferencedMedia(jsonObj, args.shownMedia);
  const mediaBlock = await enrichMediaBlock({
    mediaQueries,
    videoQueries,
    excludeUrls: args.shownMedia.map((m) => m.url),
    excludeTitles: args.shownMedia.map((m) => m.title),
    youtubeApiKey: args.youtubeApiKey,
    fetchFn: args.fetchFn,
  });

  return {
    ...normalized,
    blocks: mediaBlock ? [...normalized.blocks, mediaBlock] : normalized.blocks,
    ...(referencedMedia.length > 0 ? { referencedMedia } : {}),
    _meta: {
      provider: 'netlify-ai-gateway',
      model: finalDecision.model,
      routing: finalDecision,
      ...(args.transcript ? { transcript: args.transcript } : {}),
    },
  };
}

export async function handleAgentTurn(
  req: Request,
  deps?: AgentTurnDeps,
): Promise<Response> {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const hasGatewayEnv =
    deps?.hasGatewayEnv ??
    (() => Boolean(process.env.GOOGLE_GEMINI_BASE_URL || process.env.GEMINI_API_KEY));

  if (!hasGatewayEnv()) {
    return Response.json(
      {
        code: 'AI_GATEWAY_INACTIVE',
        error: 'Netlify AI Gateway is not active yet. Deploy to production once to activate.',
      },
      { status: 503 },
    );
  }

  let body: AgentTurnInput;
  try {
    body = (await req.json()) as AgentTurnInput;
  } catch {
    return Response.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  const hasAudioClip = Boolean(body?.audioClip?.dataUrl);
  if ((!body?.userText && !hasAudioClip) || !body?.profile || !body?.session) {
    return Response.json(
      { error: 'Missing required fields: userText (or audioClip), profile, session' },
      { status: 400 },
    );
  }

  const modelOverrides: Partial<Record<ModelTier, string>> = deps?.modelOverrides ?? {
    lite: process.env.DEEPDIVE_MODEL_LITE,
    mid: process.env.DEEPDIVE_MODEL_MID,
    frontier: process.env.DEEPDIVE_MODEL_FRONTIER,
  };
  const youtubeApiKey = deps?.youtubeApiKey ?? process.env.YOUTUBE_API_KEY;
  const generateText = deps?.generateText ?? defaultGenerateText;
  const generateStream = deps?.generateStream ?? defaultGenerateStream;
  const wantsSse = (req.headers.get('accept') ?? '').includes('text/event-stream');

  const startedAt = Date.now();
  const hasImage = Boolean(body.image?.dataUrl);
  const hasVideoKeyframes = Boolean(body.videoKeyframes?.frames?.length);
  const liteModel = resolveModelForTier('lite', modelOverrides);
  const midModel = resolveModelForTier('mid', modelOverrides);
  const frontierModel = resolveModelForTier('frontier', modelOverrides);
  const sessionAudience: AudienceLevel =
    body.session.inferredAudience ?? body.profile.defaultAudience ?? 'adult';
  const shownMedia = extractShownMedia(body.session);
  const serverInterests = await loadServerPastInterests(
    body.profile.learnerId,
    deps?.memoryStore,
  );
  const mergedPastInterests: PastInterestSummary[] = mergePastInterests(
    body.pastInterests,
    serverInterests,
    body.sessionId,
    8,
  );

  const buildPersistArgs = (
    payload: AgentTurnResponseWithMeta,
    effectiveUserText: string,
    transcript?: string,
  ) => {
    const decision = payload._meta?.routing;
    return {
      learnerId: body.profile.learnerId,
      sessionId: body.sessionId,
      sessionTitle:
        payload.memoryPatch.sessionTitleUpdate ||
        body.session.title ||
        effectiveUserText.slice(0, 36),
      userText: effectiveUserText,
      replyTo: body.replyTo,
      hasImage,
      imageName: body.image?.name,
      videoFrameCount: body.videoKeyframes?.frames?.length,
      audioTranscribed: Boolean(transcript),
      agentReplyText: payload.replyText,
      move: payload.move,
      model: payload._meta?.model ?? midModel,
      tier: decision?.tier ?? 'mid',
      audience: decision?.inferredAudience ?? sessionAudience,
      latencyMs: Date.now() - startedAt,
      blocks: payload.blocks,
      referencedMedia: payload.referencedMedia,
      keyTermsAdded: payload.memoryPatch.addLexicon?.map((l) => l.term),
      conceptsAdded: payload.memoryPatch.addNodes?.map((n) => n.label),
    };
  };

  // ---- Helper: Pre-stage routing & multimodal extraction ----
  const prepareRoutingAndParts = async () => {
    let effectiveUserText = body.userText?.trim() ?? '';
    let transcript: string | undefined;

    if (hasAudioClip && body.audioClip) {
      const audioPart = parseInlinePart(body.audioClip.dataUrl, AUDIO_DATA_URL_REGEX);
      if (audioPart) {
        const transcribed = (
          await generateText({
            model: liteModel,
            tier: 'lite',
            parts: [
              {
                text: '이 음성 녹음을 들리는 그대로 자연스러운 한국어 문장으로만 받아 적어 주세요. 다른 설명이나 따옴표는 붙이지 마세요.',
              },
              audioPart,
            ],
            jsonMode: false,
          })
        ).trim();
        if (transcribed) {
          transcript = transcribed;
          effectiveUserText = transcribed;
        }
      }
    }

    if (!effectiveUserText) {
      effectiveUserText = '음성으로 궁금한 점을 질문했습니다.';
    }

    let decision: RoutingDecision;
    let extractedContextLabel: string | undefined;
    let extractedContextText: string | undefined;
    let sendImageToFinalModel = false;

    if (hasVideoKeyframes && body.videoKeyframes) {
      const frameParts: MultimodalPart[] = [
        { text: buildCascadeExtractPrompt('video_keyframes', effectiveUserText) },
      ];
      for (const frame of body.videoKeyframes.frames.slice(0, 6)) {
        frameParts.push({ text: `[Frame at ${frame.timestampSec.toFixed(1)}s]` });
        const part = parseInlinePart(frame.dataUrl, IMAGE_DATA_URL_REGEX);
        if (part) frameParts.push(part);
      }

      extractedContextText = await generateText({
        model: midModel,
        tier: 'mid',
        parts: frameParts,
        jsonMode: false,
      });
      extractedContextLabel = `Stage 1 Motion Observation (${midModel})`;

      decision = {
        tier: 'frontier',
        model: frontierModel,
        source: 'video_cascade',
        modality: 'video_keyframes',
        needsCascade: true,
        inferredAudience: sessionAudience,
        reason: `영상 ${body.videoKeyframes.frames.length}컷 중급 관찰 후 프런티어 코칭`,
        recommendedMove: body.targetMove,
      };
    } else if (wantsSse && !hasAudioClip) {
      // 1-Hop Fast Streaming Path: skip blocking serial classifier call for snappy ~1s TTFT
      const fastTier: ModelTier = body.routingHint?.tier ?? 'mid';
      decision = {
        tier: fastTier,
        model: resolveModelForTier(fastTier, modelOverrides),
        source: body.routingHint?.tier ? 'frontier_lookahead' : 'micro_ai_classifier',
        modality: hasImage ? 'image_aesthetic' : 'text',
        needsCascade: false,
        inferredAudience: sessionAudience,
        reason: body.routingHint?.tier
          ? '프런티어 선행 설계 경로 직행'
          : '1-Hop 고속 스트리밍 (단일 호출)',
        recommendedMove: body.routingHint?.move ?? body.targetMove,
      };
      sendImageToFinalModel = hasImage;
    } else if (body.routingHint?.tier && !hasImage && !hasAudioClip) {
      decision = {
        tier: body.routingHint.tier,
        model: resolveModelForTier(body.routingHint.tier, modelOverrides),
        source: 'frontier_lookahead',
        modality: 'text',
        needsCascade: false,
        inferredAudience: sessionAudience,
        reason: '프런티어 선행 설계 경로 직행',
        recommendedMove: body.routingHint.move ?? body.targetMove,
      };
    } else {
      const routerParts: MultimodalPart[] = [
        {
          text: buildMicroRouterPrompt({
            userText: effectiveUserText,
            hasImage,
            hasVideoKeyframes: false,
            recentSummary: buildConversationSummary(body),
          }),
        },
      ];
      if (hasImage) {
        const imgPart = parseInlinePart(body.image?.dataUrl, IMAGE_DATA_URL_REGEX);
        if (imgPart) routerParts.push(imgPart);
      }

      const routerRaw = await generateText({
        model: liteModel,
        tier: 'lite',
        parts: routerParts,
        jsonMode: true,
      });
      decision = parseMicroRouterDecision(
        routerRaw,
        {
          hasImage,
          hasVideoKeyframes: false,
          userText: effectiveUserText,
          fallbackAudience: sessionAudience,
        },
        modelOverrides,
      );

      if (hasImage && decision.modality === 'image_capture' && decision.needsCascade && decision.tier !== 'lite') {
        const ocrParts: MultimodalPart[] = [
          { text: buildCascadeExtractPrompt('image_capture', effectiveUserText) },
        ];
        const imgPart = parseInlinePart(body.image?.dataUrl, IMAGE_DATA_URL_REGEX);
        if (imgPart) ocrParts.push(imgPart);

        extractedContextText = await generateText({
          model: liteModel,
          tier: 'lite',
          parts: ocrParts,
          jsonMode: false,
        });
        extractedContextLabel = `Stage 1 OCR Facts (${liteModel})`;
        sendImageToFinalModel = false;
      } else {
        sendImageToFinalModel = hasImage;
      }
    }

    const finalParts = buildMainUserParts(body, effectiveUserText, {
      includeImage: sendImageToFinalModel,
      extractedContextLabel,
      extractedContextText,
    });

    return { effectiveUserText, transcript, decision, finalParts };
  };

  // ---- SSE Streaming Response Mode ----
  if (wantsSse) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(makeSseLine(event, data)));
        };

        try {
          const prepared = await prepareRoutingAndParts();
          let decision = prepared.decision;
          const effectiveMove = decision.recommendedMove ?? body.targetMove;
          const eligiblePastInterests = selectEligiblePastInterests(
            body.session,
            prepared.effectiveUserText,
            mergedPastInterests,
          );
          const systemInstruction = buildAgentSystemPrompt(
            body.profile,
            { ...body.session, inferredAudience: decision.inferredAudience },
            effectiveMove,
            body.blueprint,
            {
              voiceMode: body.voiceMode,
              streamFormat: true,
              pastInterests: eligiblePastInterests,
              shownMedia,
              replyTo: body.replyTo,
            },
          );

          let fullRaw = '';
          let flushedLength = 0;
          let delimiterFound = false;
          const holdback = STREAM_JSON_DELIMITER.length;

          const runStream = async (model: string, tier: ModelTier) => {
            for await (const chunk of generateStream({
              model,
              tier,
              systemInstruction,
              parts: prepared.finalParts,
              jsonMode: false,
            })) {
              fullRaw += chunk;
              if (delimiterFound) continue;

              const delimIdx = fullRaw.indexOf(STREAM_JSON_DELIMITER);
              if (delimIdx !== -1) {
                delimiterFound = true;
                const remainingText = fullRaw.slice(flushedLength, delimIdx);
                if (remainingText) {
                  send('text', { delta: remainingText });
                  flushedLength = delimIdx;
                }
              } else {
                const safeEnd = Math.max(flushedLength, fullRaw.length - holdback);
                if (safeEnd > flushedLength) {
                  send('text', { delta: fullRaw.slice(flushedLength, safeEnd) });
                  flushedLength = safeEnd;
                }
              }
            }
          };

          try {
            await runStream(decision.model, decision.tier);
          } catch (primaryErr) {
            if (decision.tier === 'frontier' && flushedLength === 0) {
              fullRaw = '';
              decision = {
                ...decision,
                tier: 'mid',
                model: midModel,
                reason: `${decision.reason} (고속 중급 전환)`,
              };
              await runStream(midModel, 'mid');
            } else {
              throw primaryErr;
            }
          }

          const { replyText, jsonPart } = splitStreamPayload(fullRaw);
          if (!delimiterFound && replyText && flushedLength === 0) {
            send('text', { delta: replyText });
          }

          let parsedJson: unknown = {};
          try {
            parsedJson = JSON.parse(stripJsonFences(jsonPart));
          } catch {
            parsedJson = {};
          }

          const payload = await finalizeTurnPayload({
            body,
            effectiveUserText: prepared.effectiveUserText,
            replyTextOverride: replyText || undefined,
            parsedJson,
            decision,
            shownMedia,
            transcript: prepared.transcript,
            youtubeApiKey,
            fetchFn: deps?.fetchFn,
          });

          send('done', payload);
          await persistTurnMemory(
            buildPersistArgs(payload, prepared.effectiveUserText, prepared.transcript),
            deps?.memoryStore,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unknown stream error';
          send('error', { code: 'GENERATION_FAILED', error: message });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  }

  // ---- Non-Streaming JSON Response Mode ----
  try {
    const prepared = await prepareRoutingAndParts();
    let decision = prepared.decision;
    const effectiveMove = decision.recommendedMove ?? body.targetMove;
    const eligiblePastInterests = selectEligiblePastInterests(
      body.session,
      prepared.effectiveUserText,
      mergedPastInterests,
    );
    const dynamicSystemInstruction = [
      body.systemPrompt,
      '',
      '[Dynamic Turn Override]',
      `- Use audience tone: ${decision.inferredAudience}`,
      `- Use pedagogical move: ${effectiveMove}`,
      `- Routing rationale: ${decision.reason}`,
      `- Respond directly to the user message and emit REAL, concrete blocks matching "${effectiveMove}".`,
      eligiblePastInterests.length > 0
        ? `[Silent User Background — DO NOT mention unless directly relevant or explicitly requested; NEVER force metaphors]\n${eligiblePastInterests
            .slice(0, 3)
            .map((p) => `- ${p.title}${p.keyTerms.length ? ` (${p.keyTerms.join(', ')})` : ''}`)
            .join('\n')}`
        : '',
      shownMedia.length > 0
        ? `[Already Shown Media — DO NOT REPEAT]\n${shownMedia
            .slice(0, 12)
            .map((m) => `- "${m.title}" (${m.url})`)
            .join('\n')}`
        : '',
      body.replyTo
        ? `[User Quote-Reply ("대댓") Target]\n- ${body.replyTo.title}${body.replyTo.url ? ` (${body.replyTo.url})` : ''}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    let rawText: string;
    try {
      rawText = await generateText({
        model: decision.model,
        tier: decision.tier,
        systemInstruction: dynamicSystemInstruction,
        parts: prepared.finalParts,
        jsonMode: true,
      });
    } catch (primaryErr) {
      if (decision.tier === 'frontier') {
        decision = {
          ...decision,
          tier: 'mid',
          model: midModel,
          reason: `${decision.reason} (고속 중급 전환)`,
        };
        rawText = await generateText({
          model: midModel,
          tier: 'mid',
          systemInstruction: dynamicSystemInstruction,
          parts: prepared.finalParts,
          jsonMode: true,
        });
      } else {
        throw primaryErr;
      }
    }

    const parsedJson = JSON.parse(stripJsonFences(rawText)) as unknown;
    const payload = await finalizeTurnPayload({
      body,
      effectiveUserText: prepared.effectiveUserText,
      parsedJson,
      decision,
      shownMedia,
      transcript: prepared.transcript,
      youtubeApiKey,
      fetchFn: deps?.fetchFn,
    });

    await persistTurnMemory(
      buildPersistArgs(payload, prepared.effectiveUserText, prepared.transcript),
      deps?.memoryStore,
    );

    return Response.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown generation error';
    return Response.json(
      { code: 'GENERATION_FAILED', error: message },
      { status: 502 },
    );
  }
}

export default async (req: Request, _context: Context): Promise<Response> => {
  return handleAgentTurn(req);
};
