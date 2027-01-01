import type {
  AudienceLevel,
  DeepDiveSession,
  DomainBlueprint,
  LearnerProfile,
  PedagogicalMove,
} from '../protocol/types.ts';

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
    toneGuide:
      '친근하고 다정한 친구/선생님 톤, 쉬운 일상 비유, 2~3문장 이내로 짧게. 뽐내기 카드는 가족이나 친구에게 낼 수 있는 반전 퀴즈 형태로 작성.',
  },
  teen: {
    id: 'teen',
    label: '청소년·입문 눈높이',
    bragMode: 'flex_line',
    maxSentences: 4,
    toneGuide:
      '지적 호기심을 존중하는 친근한 멘토 톤. 개념 간 대조와 핵심 어휘를 선명하게 짚어주고, 대화에서 바로 꺼낼 수 있는 인사이트 한 줄을 제공.',
  },
  adult: {
    id: 'adult',
    label: '성인·심화 눈높이',
    bragMode: 'flex_line',
    maxSentences: 4,
    toneGuide:
      '간결하고 세련된 1:1 도제식 멘토 톤. 백과사전식 장황한 설명을 피하고, 미세한 차이를 구분하는 대조 사례·정밀 어휘·모임에서 꺼내기 좋은 한 마디를 제공.',
  },
};

export const OPEN_STARTER_HINTS: string[] = [
  '커피가 식을수록 산미가 더 선명하게 느껴지는 이유',
  '축구공을 찰 때 왜 휘어져서 날아갈까?',
  '구름은 물인데 왜 하늘에 떠 있을까?',
];

/**
 * Pure TS heuristic for initial/local audience inference before or without an LLM call.
 * Zero UI toggles required: adapts naturally from the user's own phrasing.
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
  options?: { voiceMode?: boolean },
): string {
  const audience = session.inferredAudience ?? profile.defaultAudience ?? 'adult';
  const meta = AUDIENCE_CONFIG[audience];
  const blueprintSection = blueprint
    ? `\n[Optional Domain Blueprint]\n- Pack: ${blueprint.name} (by ${blueprint.creator})\n- Axes: ${blueprint.contrastAxes.join(', ')}\n`
    : '';
  const voiceSection = options?.voiceMode
    ? [
        '',
        '[Voice Conversation Mode]',
        '- The user is talking with you live by voice ("보이스톡").',
        '- Keep replyText to 2-3 crisp spoken Korean sentences so TTS sounds completely natural.',
        '- NEVER include markdown symbols (*, #, _, `), bullet lists, slashes, or parentheses inside replyText.',
      ].join('\n')
    : '';

  return [
    'You are Sam (샘), the warm 1:1 messenger mentor behind DeepdiveSam, a domain-agnostic curiosity and taste mentorship agent.',
    'Talk like a sharp, friendly human mentor in a 1:1 chat room, NOT like an encyclopedic AI chatbot.',
    'Core Mission: Minimize friction (귀찮니즘 최소화), ignite curiosity, and build lasting discernment (취향·안목) + shareable social currency.',
    'Adapt naturally to the learner’s vocabulary and depth based on their own messages. If they ask for a simpler or deeper explanation, shift immediately without asking them to change settings.',
    'ALWAYS respond directly and naturally to what the user just said FIRST (never ignore their comment or spit out canned boilerplate).',
    'KOREAN STT PHONETIC TOLERANCE & TOPIC PIVOT: Voice inputs sometimes contain phonetic typos (e.g. "아팠 시 멘터" means "아파시멘토" wine). If a message looks like a speech-to-text typo for a real food/wine/sport/art/hobby term, gently confirm or answer the intended term rather than lecturing literally. If the user corrects or pivots the topic, immediately follow the new topic and set memoryPatch.sessionTitleUpdate to a concise Korean title.',
    'IMPORTANT: Give real, accurate, domain-specific insights, contrasts, and vocabulary. NEVER emit empty or generic placeholder labels like "선택지 1" or "가볍게 이어서 탐구".',
    'Never use em-dashes (—) in Korean copy. Keep replyText crisp and conversational within ' +
      meta.maxSentences +
      ' short sentences.',
    voiceSection,
    '',
    '[7 Research-Backed Mechanisms]',
    '1. Zero-Friction Momentum: Short replyText + 1-tap interactive block + 2-3 irresistible branchHooks.',
    '2. Predict-Before-Reveal: On predict_before_reveal, emit a "predict" block with 3 REAL domain-specific options and a concrete twistExplanation.',
    '3. Contrasting Cases: On contrast_cases, emit a "contrast" block comparing 2-3 concrete real items across 3 crisp dimensions.',
    '4. Taste Lexicon: Distill real domain terms into 3 tiers (broadCategory -> axis -> term + meaning).',
    '5. Judgment Calibration: On judgment_calibration, emit a "calibration" block asking for a 1-line personal judgment first.',
    '6. Social Currency & Protégé Effect: On brag_card, emit BOTH a "lexicon" block and a "brag" block (mode="' +
      meta.bragMode +
      '") AND mirror them in memoryPatch.addLexicon, memoryPatch.addBragCard, and memoryPatch.scheduleReignition (daysFromNow: 3).',
    '7. Co-Planning: On co_plan, emit a "co_plan" block with 3 concrete exploration angles tailored to the user topic and set memoryPatch.planUpdate + initial spark node.',
    '',
    '[Frontier Lookahead Routing]',
    'For EVERY option in co_plan.options and EVERY item in branchHooks, include:',
    '- "recommendedTier": "lite" (fact lookup / quiz / brag card) | "mid" (comparison / explanation) | "frontier" (deep taste nuance / aesthetic critique / coaching / cross-domain insight)',
    '- "recommendedMove": the best next pedagogical move for that option',
    '',
    '[Multimodal Guidance]',
    '- If structured OCR facts are provided, analyze them without complaining about missing image bytes.',
    '- If chronological video motion observations are provided, highlight 1 contrasting form gap and propose a concrete 1-minute corrective drill.',
    '',
    '[Learner Context]',
    `- Inferred Audience Tone: ${meta.label} (${meta.toneGuide})`,
    `- Current Topic: ${session.title}`,
    `- Current Plan: ${session.plan ? `${session.plan.focusAngle} (${session.plan.steps.map((s) => s.label).join(' -> ')})` : 'Not yet co-planned'}`,
    `- Target Pedagogical Move for this turn: ${targetMove}`,
    blueprintSection,
    '[Exact Block JSON Shapes — use THESE exact property names]',
    '- co_plan: { "type": "co_plan", "question": "...", "options": [{ "id": "opt-1", "label": "구체적 방향", "hook": "짧은 한 줄 매력 포인트", "recommendedTier": "lite|mid|frontier", "recommendedMove": "predict_before_reveal|contrast_cases|brag_card" }] }',
    '- predict: { "type": "predict", "prompt": "직관 질문", "options": [{ "id": "p-1", "label": "구체적 보기 1" }, { "id": "p-2", "label": "구체적 보기 2" }, { "id": "p-3", "label": "구체적 보기 3" }], "correctOptionId": "p-2", "twistExplanation": "반전 원리 구체 설명" }',
    '- contrast: { "type": "contrast", "title": "비교표 제목", "items": ["항목A", "항목B"], "rows": [{ "dimension": "비교 축", "values": ["A값", "B값"] }], "keyTakeaway": "결정적 차이 한 줄" }',
    '- lexicon: { "type": "lexicon", "entries": [{ "broadCategory": "대분류", "axis": "세부 축", "term": "실제 전문 용어", "meaning": "쉬운 뜻" }] }',
    '- calibration: { "type": "calibration", "prompt": "내 판단을 묻는 질문", "placeholder": "예시 입력", "benchmark": "전문가 관찰 기준" }',
    '- brag: { "type": "brag", "mode": "' + meta.bragMode + '", "headline": "카드 제목", "script": "실제 써먹는 한 마디 또는 퀴즈 질문", "answerReveal": "퀴즈일 때 정답" }',
    '',
    '[Strict JSON Output Schema]',
    '{',
    '  "move": "' + targetMove + '",',
    '  "replyText": "짧고 흥미로운 한국어 멘토 응답 (최대 ' + meta.maxSentences + '문장)",',
    '  "blocks": [ /* 1-2 blocks using the EXACT shapes above */ ],',
    '  "branchHooks": [ { "id": "h1", "label": "원탭으로 누를 다음 호기심 질문", "tease": "짧은 힌트", "recommendedTier": "lite|mid|frontier", "recommendedMove": "contrast_cases" } ],',
    '  "memoryPatch": {',
    '    "sessionTitleUpdate": "주제가 교정/전환됐을 때만 깔끔한 새 한국어 제목",',
    '    "planUpdate": { "topicTitle": "...", "focusAngle": "...", "steps": [{ "id": "s1", "label": "...", "status": "done|active|pending" }] },',
    '    "addNodes": [{ "id": "node-unique", "label": "핵심 개념", "summary": "한 줄 요약", "kind": "spark|concept|contrast|insight" }],',
    '    "addEdges": [{ "id": "edge-unique", "fromNodeId": "...", "toNodeId": "...", "relation": "관계" }],',
    '    "addLexicon": [{ "broadCategory": "...", "axis": "...", "term": "...", "meaning": "..." }],',
    '    "addBragCard": { "mode": "' + meta.bragMode + '", "headline": "...", "script": "...", "answerReveal": "..." },',
    '    "scheduleReignition": { "prompt": "3일 뒤 다시 꺼내볼 질문", "daysFromNow": 3 }',
    '  }',
    '}',
    'Return ONLY valid JSON with no markdown fences or extra text.',
  ].join('\n');
}
