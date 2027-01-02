import type {
  AudienceLevel,
  DeepDiveSession,
  DomainBlueprint,
  LearnerProfile,
  PastInterestSummary,
  PedagogicalMove,
  ReplyReference,
} from '../protocol/types.ts';
import { STREAM_JSON_DELIMITER } from '../protocol/validate.ts';

export interface AudienceMeta {
  id: AudienceLevel;
  label: string;
  bragMode: 'flex_line' | 'reverse_quiz';
  maxSentences: number;
  toneGuide: string;
}

export const AUDIENCE_CONFIG: Record<AudienceLevel, AudienceMeta> = {
  child: {
    id: 'child',
    label: '어린이 눈높이',
    bragMode: 'reverse_quiz',
    maxSentences: 3,
    toneGuide: '다정한 친구 톤, 쉬운 비유, 2~3문장. 뽐내기는 가족 반전 퀴즈(reverse_quiz).',
  },
  teen: {
    id: 'teen',
    label: '청소년·입문 눈높이',
    bragMode: 'flex_line',
    maxSentences: 4,
    toneGuide: '친근한 멘토 톤, 구조 대조와 핵심 어휘 중심, 한 줄 인사이트.',
  },
  adult: {
    id: 'adult',
    label: '성인·심화 눈높이',
    bragMode: 'flex_line',
    maxSentences: 4,
    toneGuide: '간결하고 세련된 도제식 멘토 톤, 미세한 차이·정밀 어휘·한 마디 뽐내기.',
  },
};

export const OPEN_STARTER_HINTS: string[] = [
  '커피가 식을수록 산미가 더 선명하게 느껴지는 이유',
  '축구공을 찰 때 왜 휘어져서 날아갈까?',
  '구름은 물인데 왜 하늘에 떠 있을까?',
];

/**
 * Pure TS heuristic for initial/local audience inference before or without an LLM call.
 */
export function inferAudienceHeuristic(text: string): AudienceLevel {
  const t = text.trim();
  if (!t) return 'adult';

  if (/(어린이|초등|유치원|아기|쉽게 알려|쉽게 설명|쉽게 말해|엄마|아빠)/.test(t)) {
    return 'child';
  }
  if (/(중학생|고등학생|수행평가|시험|중학교|고등학교)/.test(t)) {
    return 'teen';
  }
  if (
    /(하늘|구름|공룡|고양이|강아지|비 오는|흙냄새|휘어|왜 안 떨어져)/.test(t) &&
    /(야\??|까\??|줘!?|거야\??|알려줘)$/.test(t)
  ) {
    return 'child';
  }
  return 'adult';
}

export function selectNextPedagogicalMove(
  session: DeepDiveSession,
  _profile: LearnerProfile,
): PedagogicalMove {
  const agentTurns = session.messages.filter((m) => m.role === 'agent').length;

  if (agentTurns === 0) return 'co_plan';
  if (agentTurns === 1) return 'predict_before_reveal';
  if (agentTurns === 2) return 'contrast_cases';
  if (agentTurns === 3) return 'brag_card';
  if (agentTurns === 4) return 'judgment_calibration';

  const cycle: PedagogicalMove[] = [
    'predict_before_reveal',
    'contrast_cases',
    'brag_card',
    'judgment_calibration',
  ];
  return cycle[(agentTurns - 5) % cycle.length];
}

export function buildAgentSystemPrompt(
  profile: LearnerProfile,
  session: DeepDiveSession,
  targetMove: PedagogicalMove,
  blueprint?: DomainBlueprint,
  options?: {
    voiceMode?: boolean;
    streamFormat?: boolean;
    pastInterests?: PastInterestSummary[];
    shownMedia?: { title: string; url: string; sourceLabel?: string }[];
    replyTo?: ReplyReference;
  },
): string {
  const audience = session.inferredAudience ?? profile.defaultAudience ?? 'adult';
  const meta = AUDIENCE_CONFIG[audience];
  const blueprintSection = blueprint
    ? `\n[Pack: ${blueprint.name} by ${blueprint.creator} | Axes: ${blueprint.contrastAxes.join(', ')}]\n`
    : '';
  const voiceRule = options?.voiceMode
    ? 'VOICE MODE: 2-3 crisp spoken Korean sentences with zero markdown, bullets, slashes, or parentheses.'
    : '';

  const pastInterestsSection =
    options?.pastInterests && options.pastInterests.length > 0
      ? [
          '[Silent User Background — STRICT NO-FORCING RULE]',
          ...options.pastInterests.slice(0, 3).map((item) => {
            const tags = [...item.keyTerms, ...item.concepts].filter(Boolean).slice(0, 4);
            return `- ${item.title}${tags.length > 0 ? ` (${tags.join(', ')})` : ''}`;
          }),
          'DEFAULT BEHAVIOR: Ignore this background list and stay 100% focused on the current topic.',
          'NEVER force a past topic into a simile or metaphor (e.g., NEVER say "마치 [과거 주제]처럼...").',
          'Mention a past topic ONLY if (a) the user explicitly brings it up, OR (b) both topics share a real, direct domain/scientific mechanism (e.g., wine fermentation <-> coffee fermentation).',
          'If the current topic is an unrelated domain (e.g., painting exhibition vs wine), DO NOT mention the past topic at all.',
        ].join('\n')
      : '';

  const shownMediaSection =
    options?.shownMedia && options.shownMedia.length > 0
      ? [
          '[Already Shown Media Cards — DO NOT REPEAT]',
          ...options.shownMedia.slice(0, 12).map((m) => `- "${m.title}" (${m.url})`),
          'Keep "mediaQueries": [] and "videoQueries": [] unless introducing a genuinely NEW visual subject not listed above.',
          'When referring back to an already-shown card/link, do NOT re-query it; instead emit its exact title and url in "referencedMedia" so the UI shows a compact quote chip.',
        ].join('\n')
      : '';

  const replyToSection = options?.replyTo
    ? [
        '[User Quote-Reply ("대댓") Target]',
        `- Title: ${options.replyTo.title}`,
        options.replyTo.url ? `- URL: ${options.replyTo.url}` : '',
        options.replyTo.snippet ? `- Context: ${options.replyTo.snippet}` : '',
        'Answer directly in relation to this quoted resource first.',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const blockShapes = [
    '[Exact Block JSON Shapes]',
    '- co_plan: {"type":"co_plan","question":"...","options":[{"id":"opt-1","label":"구체적 방향","hook":"매력 포인트","recommendedTier":"lite|mid","recommendedMove":"predict_before_reveal|contrast_cases|brag_card"}]}',
    '- predict: {"type":"predict","prompt":"질문","options":[{"id":"p-1","label":"구체 보기"},{"id":"p-2","label":"구체 보기"},{"id":"p-3","label":"구체 보기"}],"correctOptionId":"p-2","twistExplanation":"반전 원리"}',
    '- contrast: {"type":"contrast","title":"비교표","items":["항목A","항목B"],"rows":[{"dimension":"비교축","values":["A","B"]}],"keyTakeaway":"핵심 한 줄"}',
    '- lexicon: {"type":"lexicon","entries":[{"broadCategory":"대분류","axis":"축","term":"실제 용어","meaning":"쉬운 뜻"}]}',
    '- calibration: {"type":"calibration","prompt":"질문","placeholder":"예시","benchmark":"전문가 기준"}',
    `- brag: {"type":"brag","mode":"${meta.bragMode}","headline":"제목","script":"실제 한 마디/퀴즈","answerReveal":"정답"}`,
    'Routing tier rule: For standard text co_plan options and branchHooks, use "mid" or "lite". Reserve "frontier" ONLY for deep multi-axis critique or video motion coaching.',
  ].join('\n');

  const jsonBody = [
    '{',
    `  "move": "${targetMove}",`,
    '  "inferredAudience": "child|teen|adult",',
    options?.streamFormat ? '' : `  "replyText": "짧은 한국어 응답 (최대 ${meta.maxSentences}문장)",`,
    '  "blocks": [ /* 1-2 blocks matching move */ ],',
    '  "branchHooks": [{"id":"h1","label":"다음 원탭 질문","tease":"힌트","recommendedTier":"lite|mid","recommendedMove":"contrast_cases"}],',
    '  "referencedMedia": [],',
    '  "mediaQueries": [{"query":"위키백과 영문/한글 표제어(새로운 시각 개념일 때만, 아니면 빈 배열)","caption":"사진 설명"}],',
    '  "videoQueries": [{"query":"구체적 유튜브 검색어(새로운 영상 주제일 때만, 아니면 빈 배열)","title":"추천 영상 제목","reason":"시청 포인트"}],',
    '  "memoryPatch": {',
    '    "sessionTitleUpdate": "주제 교정/전환 시 새 제목",',
    '    "planUpdate": {"topicTitle":"...","focusAngle":"...","steps":[{"id":"s1","label":"...","status":"done|active|pending"}]},',
    '    "addNodes": [{"id":"node-id","label":"개념","summary":"요약","kind":"spark|concept|contrast|insight"}],',
    '    "addLexicon": [{"broadCategory":"...","axis":"...","term":"...","meaning":"..."}],',
    `    "addBragCard": {"mode":"${meta.bragMode}","headline":"...","script":"...","answerReveal":"..."},`,
    '    "scheduleReignition": {"prompt":"3일 뒤 질문","daysFromNow":3}',
    '  }',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  const outputRule = options?.streamFormat
    ? [
        '[Output Format — STREAMING]',
        `1. First write ONLY the natural Korean mentor replyText (${meta.maxSentences} short sentences max, NO JSON, NO markdown fences).`,
        `2. On a new line output exactly: ${STREAM_JSON_DELIMITER}`,
        '3. Immediately after, output ONLY valid JSON (no markdown fences):',
        jsonBody,
      ].join('\n')
    : ['[Output Format — Return ONLY valid JSON]', jsonBody].join('\n');

  return [
    'You are Sam (샘), a warm 1:1 messenger mentor for DeepdiveSam (domain-agnostic curiosity & taste coach).',
    'Respond directly to what the user just said first, naturally like a sharp friend.',
    'Korean STT tolerance: if a message looks like a speech-to-text typo (e.g. "아팠 시 멘터" -> "아파시멘토"), understand the intended term gently and set sessionTitleUpdate.',
    'NEVER emit placeholder labels ("선택지 1", "가볍게 이어서 탐구") and NEVER invent raw URLs. Provide accurate Wikipedia titles in mediaQueries (0-2, ONLY for genuinely new visual concepts) and YouTube search terms in videoQueries (0-2, ONLY for new video topics) so the server attaches real verified cards.',
    'Never use em-dashes (—).',
    `Audience: ${meta.label} (${meta.toneGuide}) | Topic: ${session.title} | Move: ${targetMove}`,
    session.plan ? `Plan: ${session.plan.focusAngle}` : '',
    voiceRule,
    blueprintSection,
    pastInterestsSection,
    shownMediaSection,
    replyToSection,
    blockShapes,
    outputRule,
  ]
    .filter(Boolean)
    .join('\n');
}
