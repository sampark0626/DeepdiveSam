import { inferAudienceHeuristic } from '../pedagogy/policy.ts';
import type {
  AudienceLevel,
  InputModality,
  ModelTier,
  PedagogicalMove,
  RoutingDecision,
} from '../protocol/types.ts';
import { stripJsonFences } from '../protocol/validate.ts';

/**
 * Live-verified Netlify AI Gateway Gemini model tiers.
 * Env overrides supported in serverless runtime:
 * DEEPDIVE_MODEL_LITE / DEEPDIVE_MODEL_MID / DEEPDIVE_MODEL_FRONTIER
 */
export const DEFAULT_TIER_MODELS: Record<ModelTier, string> = {
  lite: 'gemini-3.1-flash-lite',
  mid: 'gemini-3-flash-preview',
  frontier: 'gemini-3.1-pro-preview',
};

const VALID_TIERS = new Set<ModelTier>(['lite', 'mid', 'frontier']);
const VALID_AUDIENCES = new Set<AudienceLevel>(['child', 'teen', 'adult']);
const VALID_MODALITIES = new Set<InputModality>([
  'text',
  'image_capture',
  'image_aesthetic',
  'video_keyframes',
]);
const VALID_MOVES = new Set<PedagogicalMove>([
  'co_plan',
  'predict_before_reveal',
  'contrast_cases',
  'lexicon_extract',
  'judgment_calibration',
  'brag_card',
  're_ignite',
]);

export function resolveModelForTier(
  tier: ModelTier,
  overrides?: Partial<Record<ModelTier, string>>,
): string {
  const override = overrides?.[tier];
  if (override && override.trim()) return override.trim();
  return DEFAULT_TIER_MODELS[tier];
}

export function buildMicroRouterPrompt(input: {
  userText: string;
  hasImage: boolean;
  hasVideoKeyframes: boolean;
  recentSummary: string;
}): string {
  return [
    'You are the dynamic routing & audience classifier for DeepdiveSam.',
    'Decide in ONE pass: optimal model tier, input modality, whether a 2-stage vision/OCR cascade helps, best pedagogical move, AND the natural audience level (tone/depth) inferred directly from the user phrasing.',
    'Minimize credit cost WITHOUT hurting taste/connoisseurship coaching depth.',
    '',
    '[Audience Inference Criteria — NO manual setting needed]',
    '- "child": playful/simple phrasing, elementary curiosity, informal kid questions, or explicit request for easy explanation ("쉽게", "어린이", "초등").',
    '- "teen": middle/high-school level curiosity, school/club/exam cues, clear curiosity without jargon.',
    '- "adult": mature phrasing, nuanced taste/strategy/craft/connoisseurship inquiry, or default when ambiguous.',
    '',
    '[Routing Criteria]',
    '- tier="lite": simple fact lookup, quick definitions, short quiz/brag generation, casual confirmation, or pure OCR text extraction.',
    '- tier="mid": moderate explanation, multi-item comparison, everyday guidance, or motion frame observation.',
    '- tier="frontier": starting a new deep inquiry (co_plan), aesthetic/composition photo critique (art, architecture, food plating, leather/craft), nuanced taste/preference analysis, judgment calibration, cross-domain analogy, or surprising pivot in conversation.',
    '',
    '[Modality & Cascade Criteria]',
    '- If hasVideoKeyframes is true: modality="video_keyframes", needsCascade=true, tier="frontier".',
    '- Else if hasImage is true:',
    '  - Label, receipt, book page, menu, screenshot, stats table -> modality="image_capture", needsCascade=true.',
    '  - Painting, interior, architecture, craft texture, plating, scenery -> modality="image_aesthetic", needsCascade=false, tier="frontier".',
    '- Else: modality="text", needsCascade=false.',
    '',
    '[Context]',
    `- hasImage: ${input.hasImage}`,
    `- hasVideoKeyframes: ${input.hasVideoKeyframes}`,
    input.recentSummary ? `- Recent summary:\n${input.recentSummary}` : '- Recent summary: (new session)',
    `- User input: ${input.userText}`,
    '',
    'Return ONLY valid JSON:',
    '{',
    '  "tier": "lite | mid | frontier",',
    '  "modality": "text | image_capture | image_aesthetic | video_keyframes",',
    '  "needsCascade": true | false,',
    '  "inferredAudience": "child | teen | adult",',
    '  "recommendedMove": "co_plan | predict_before_reveal | contrast_cases | lexicon_extract | judgment_calibration | brag_card | re_ignite",',
    '  "reason": "15자~35자 내외 한국어 판단 근거"',
    '}',
  ].join('\n');
}

export function parseMicroRouterDecision(
  rawJson: string,
  defaults: {
    hasImage: boolean;
    hasVideoKeyframes: boolean;
    userText?: string;
    fallbackAudience?: AudienceLevel;
  },
  modelOverrides?: Partial<Record<ModelTier, string>>,
): RoutingDecision {
  const fallbackModality: InputModality = defaults.hasVideoKeyframes
    ? 'video_keyframes'
    : defaults.hasImage
      ? 'image_capture'
      : 'text';
  const fallbackTier: ModelTier = defaults.hasVideoKeyframes ? 'frontier' : 'mid';
  const fallbackNeedsCascade = defaults.hasVideoKeyframes || defaults.hasImage;
  const fallbackAudience: AudienceLevel =
    defaults.fallbackAudience ?? inferAudienceHeuristic(defaults.userText ?? '');

  try {
    const parsed = JSON.parse(stripJsonFences(rawJson)) as Record<string, unknown>;
    const tier: ModelTier =
      typeof parsed.tier === 'string' && VALID_TIERS.has(parsed.tier as ModelTier)
        ? (parsed.tier as ModelTier)
        : fallbackTier;
    const modality: InputModality =
      typeof parsed.modality === 'string' &&
      VALID_MODALITIES.has(parsed.modality as InputModality)
        ? (parsed.modality as InputModality)
        : fallbackModality;
    const needsCascade =
      typeof parsed.needsCascade === 'boolean'
        ? parsed.needsCascade
        : fallbackNeedsCascade;
    const inferredAudience: AudienceLevel =
      typeof parsed.inferredAudience === 'string' &&
      VALID_AUDIENCES.has(parsed.inferredAudience as AudienceLevel)
        ? (parsed.inferredAudience as AudienceLevel)
        : fallbackAudience;
    const recommendedMove =
      typeof parsed.recommendedMove === 'string' &&
      VALID_MOVES.has(parsed.recommendedMove as PedagogicalMove)
        ? (parsed.recommendedMove as PedagogicalMove)
        : undefined;
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim()
        : 'AI 동적 맥락 판단';

    return {
      tier,
      model: resolveModelForTier(tier, modelOverrides),
      source: 'micro_ai_classifier',
      modality,
      needsCascade,
      inferredAudience,
      reason,
      recommendedMove,
    };
  } catch {
    return {
      tier: fallbackTier,
      model: resolveModelForTier(fallbackTier, modelOverrides),
      source: 'micro_ai_classifier',
      modality: fallbackModality,
      needsCascade: fallbackNeedsCascade,
      inferredAudience: fallbackAudience,
      reason: '기본 동적 판별 폴백',
    };
  }
}

export function buildCascadeExtractPrompt(
  modality: 'image_capture' | 'video_keyframes',
  userText: string,
): string {
  if (modality === 'video_keyframes') {
    return [
      'You are Stage 1 (visual motion observer) for DeepdiveSam.',
      'Analyze the provided chronological video keyframes carefully.',
      'Describe in concise Korean bullet points:',
      '1) Subject & activity detected',
      '2) Phase-by-phase breakdown using frame timestamps (준비 -> 전환 -> 핵심 동작/임팩트 -> 마무리)',
      '3) 1-2 noticeable biomechanical/form strengths and 1-2 observable improvement points (be factual, no guessing beyond visible frames)',
      '4) Any key equipment/environment context',
      `User question: ${userText}`,
    ].join('\n');
  }

  return [
    'You are Stage 1 (lightweight OCR & structured fact extractor) for DeepdiveSam.',
    'Extract all readable text, names, numbers, dates, specs, labels, or key visual items from this image/screenshot in concise structured Korean.',
    'Do not write coaching essays. Only output clean factual details so Stage 2 can analyze cheaply.',
    `User question: ${userText}`,
  ].join('\n');
}
