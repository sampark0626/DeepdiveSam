import { GoogleGenAI } from '@google/genai';
import type { Config, Context } from '@netlify/functions';
import type {
  AgentTurnInput,
  ModelTier,
  RoutingDecision,
} from '../../src/agent-core/protocol/types.ts';
import {
  normalizeAgentTurnOutput,
  stripJsonFences,
} from '../../src/agent-core/protocol/validate.ts';
import {
  buildCascadeExtractPrompt,
  buildMicroRouterPrompt,
  parseMicroRouterDecision,
  resolveModelForTier,
} from '../../src/agent-core/routing/router.ts';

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
  generateText?: (args: GenerateTextArgs) => Promise<string>;
}

const IMAGE_DATA_URL_REGEX = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/;
const AUDIO_DATA_URL_REGEX = /^data:(audio\/[a-zA-Z0-9.+-]+)(?:;[^,]*)?;base64,(.+)$/;

function parseImageInlinePart(dataUrl?: string): MultimodalPart | null {
  if (!dataUrl) return null;
  const match = dataUrl.match(IMAGE_DATA_URL_REGEX);
  if (!match) return null;
  return {
    inlineData: {
      mimeType: match[1],
      data: match[2],
    },
  };
}

function parseAudioInlinePart(dataUrl?: string): MultimodalPart | null {
  if (!dataUrl) return null;
  const match = dataUrl.match(AUDIO_DATA_URL_REGEX);
  if (!match) return null;
  return {
    inlineData: {
      mimeType: match[1],
      data: match[2],
    },
  };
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
  const promptText = [
    recentHistory ? `[Recent Conversation]\n${recentHistory}\n` : '',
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
    const imgPart = parseImageInlinePart(body.image?.dataUrl);
    if (imgPart) parts.push(imgPart);
  }

  return parts;
}

async function defaultGenerateText(args: GenerateTextArgs): Promise<string> {
  // Official SDK with zero args automatically uses Netlify AI Gateway injected env vars.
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
  const generateText = deps?.generateText ?? defaultGenerateText;

  const hasImage = Boolean(body.image?.dataUrl);
  const hasVideoKeyframes = Boolean(body.videoKeyframes?.frames?.length);
  const liteModel = resolveModelForTier('lite', modelOverrides);
  const midModel = resolveModelForTier('mid', modelOverrides);
  const frontierModel = resolveModelForTier('frontier', modelOverrides);

  try {
    let effectiveUserText = body.userText?.trim() ?? '';
    let transcript: string | undefined;

    if (hasAudioClip && body.audioClip) {
      const audioPart = parseAudioInlinePart(body.audioClip.dataUrl);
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

    // Path 1: Frontier Lookahead — 0 extra classifier calls when user taps a pre-planned option
    const sessionAudience =
      body.session.inferredAudience ?? body.profile.defaultAudience ?? 'adult';

    if (body.routingHint?.tier && !hasImage && !hasVideoKeyframes && !hasAudioClip) {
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
    }
    // Path 2: Video Keyframes 2-Stage Cascade (Mid observes frames -> Frontier coaches text-only)
    else if (hasVideoKeyframes && body.videoKeyframes) {
      const frameParts: MultimodalPart[] = [
        { text: buildCascadeExtractPrompt('video_keyframes', effectiveUserText) },
      ];
      for (const frame of body.videoKeyframes.frames.slice(0, 6)) {
        frameParts.push({ text: `[Frame at ${frame.timestampSec.toFixed(1)}s]` });
        const part = parseImageInlinePart(frame.dataUrl);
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
    }
    // Path 3: Micro-AI Dynamic Classifier for unexpected free-text or photo/screenshot
    else {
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
        const imgPart = parseImageInlinePart(body.image?.dataUrl);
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

      // 2-Stage OCR Cascade for text-heavy captures when routing upward to Mid/Frontier
      if (hasImage && decision.modality === 'image_capture' && decision.needsCascade && decision.tier !== 'lite') {
        const ocrParts: MultimodalPart[] = [
          { text: buildCascadeExtractPrompt('image_capture', effectiveUserText) },
        ];
        const imgPart = parseImageInlinePart(body.image?.dataUrl);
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

    const effectiveMove = decision.recommendedMove ?? body.targetMove;
    const dynamicSystemInstruction = [
      body.systemPrompt,
      '',
      '[Dynamic Turn Override]',
      `- Use audience tone: ${decision.inferredAudience}`,
      `- Use pedagogical move: ${effectiveMove}`,
      `- Routing rationale: ${decision.reason}`,
      `- Respond directly to the user message and emit REAL, concrete blocks matching "${effectiveMove}".`,
    ].join('\n');

    let rawText: string;
    try {
      rawText = await generateText({
        model: decision.model,
        tier: decision.tier,
        systemInstruction: dynamicSystemInstruction,
        parts: finalParts,
        jsonMode: true,
      });
    } catch (primaryErr) {
      if (decision.tier === 'frontier') {
        // Server-side fast fallback to mid model so the user still gets a real AI reply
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
          parts: finalParts,
          jsonMode: true,
        });
      } else {
        throw primaryErr;
      }
    }

    const parsed = JSON.parse(stripJsonFences(rawText)) as unknown;
    const normalized = normalizeAgentTurnOutput(
      parsed,
      effectiveMove,
      body.session.title || effectiveUserText,
      decision.inferredAudience,
    );

    return Response.json({
      ...normalized,
      _meta: {
        provider: 'netlify-ai-gateway',
        model: decision.model,
        routing: decision,
        ...(transcript ? { transcript } : {}),
      },
    });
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
