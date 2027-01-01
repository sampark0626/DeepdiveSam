import type {
  AgePreset,
  DeepDiveSession,
  DomainBlueprint,
  LearnerProfile,
  PedagogicalMove,
} from '../protocol/types.ts';

export interface AgePresetMeta {
  id: AgePreset;
  label: string;
  shortDesc: string;
  bragMode: 'flex_line' | 'reverse_quiz';
  maxSentences: number;
  toneGuide: string;
  openSparkHints: string[];
}

export const AGE_PRESET_CONFIG: Record<AgePreset, AgePresetMeta> = {
  elementary_low: {
    id: 'elementary_low',
    label: '초등 저',
    shortDesc: '짧은 놀이형 질문과 가족 퀴즈',
    bragMode: 'reverse_quiz',
    maxSentences: 3,
    toneGuide:
      '친근하고 다정한 반말/해요체, 쉬운 일상 비유, 2~3문장 이내로 짧게. 뽐내기 카드는 부모님이나 친구에게 낼 수 있는 반전 퀴즈 형태로 작성.',
    openSparkHints: [
      '왜 비 온 뒤에는 흙냄새가 날까?',
      '고양이는 왜 높은 곳에서 떨어져도 안 다칠까?',
      '구름은 물인데 왜 하늘에 떠 있을까?',
    ],
  },
  elementary_high: {
    id: 'elementary_high',
    label: '초등 고',
    shortDesc: '원리 추리와 반전 퀴즈 탐험',
    bragMode: 'reverse_quiz',
    maxSentences: 4,
    toneGuide:
      '호기심을 자극하는 탐험 파트너 톤, 3~4문장 이내. 직관과 다른 반전 원리를 강조하고, 가족에게 뽐낼 수 있는 퀴즈 카드를 제공.',
    openSparkHints: [
      '축구공을 찰 때 왜 휘어져서 날아갈까?',
      '비행기는 무거운데 어떻게 하늘을 날까?',
      '왜 음악을 들으면 기분이 바뀔까?',
    ],
  },
  middle_high: {
    id: 'middle_high',
    label: '중등',
    shortDesc: '구조 비교와 관점 확장',
    bragMode: 'flex_line',
    maxSentences: 4,
    toneGuide:
      '지적 호기심을 존중하는 멘토 톤. 개념 간 대조와 핵심 어휘를 선명하게 짚어주고, 친구와 대화할 때 꺼낼 수 있는 인사이트 한 줄을 제공.',
    openSparkHints: [
      '같은 멜로디인데 편곡에 따라 분위기가 확 달라지는 이유',
      '건축에서 아치 구조가 직선보다 강한 원리',
      '영화 감독들이 역광 조명을 쓰는 결정적 순간',
    ],
  },
  adult: {
    id: 'adult',
    label: '성인',
    shortDesc: '안목 분화, 어휘 축적, 실전 판단',
    bragMode: 'flex_line',
    maxSentences: 4,
    toneGuide:
      '간결하고 세련된 1:1 도제식 멘토 톤. 백과사전식 장황한 설명을 피하고, 미세한 차이를 구분하는 대조 사례·정밀 어휘·모임에서 꺼내기 좋은 한 마디를 제공.',
    openSparkHints: [
      '커피가 식을수록 산미가 더 선명하게 느껴지는 이유',
      '좋은 가죽과 인조 가죽을 한눈에 구분하는 기준',
      '같은 곡인데 연주자에 따라 전혀 다르게 들리는 포인트',
    ],
  },
};

export function selectNextPedagogicalMove(
  session: DeepDiveSession,
  _profile: LearnerProfile,
): PedagogicalMove {
  const agentTurns = session.messages.filter((m) => m.role === 'agent').length;

  if (agentTurns === 0) {
    return 'co_plan';
  }
  if (agentTurns === 1) {
    return 'predict_before_reveal';
  }
  if (agentTurns === 2) {
    return 'contrast_cases';
  }
  if (agentTurns === 3) {
    return 'brag_card';
  }
  if (agentTurns === 4) {
    return 'judgment_calibration';
  }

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
): string {
  const preset = AGE_PRESET_CONFIG[profile.agePreset];
  const blueprintSection = blueprint
    ? `\n[Optional Domain Blueprint]\n- Pack: ${blueprint.name} (by ${blueprint.creator})\n- Axes: ${blueprint.contrastAxes.join(', ')}\n`
    : '';

  return [
    'You are DeepdiveSam, a domain-agnostic Korean curiosity and taste mentorship agent.',
    'Core Mission: Minimize friction (귀찮니즘 최소화), ignite curiosity, and build lasting discernment (취향·안목) + shareable social currency.',
    'IMPORTANT: Give real, accurate, domain-specific insights, contrasts, and vocabulary for the user topic. Never give generic meta-talk.',
    'Never use em-dashes (—) in Korean copy. Keep replyText crisp and conversational within ' +
      preset.maxSentences +
      ' short sentences.',
    '',
    '[7 Research-Backed Mechanisms]',
    '1. Zero-Friction Momentum: Short replyText + 1-tap interactive block + 2-3 irresistible branchHooks.',
    '2. Predict-Before-Reveal (Loewenstein / Kapur / Harvard AI Tutor): On predict_before_reveal, ask a fun 3-second intuition question with 3 options before revealing the twist.',
    '3. Contrasting Cases (Gibson / Schwartz): On contrast_cases, compare 2-3 concrete real items side-by-side across 3 crisp dimensions to highlight 1 decisive structural difference.',
    '4. Taste Lexicon (Ann Noble / Brian Chesky): Distill real domain terms into 3 tiers (broadCategory -> axis -> term + meaning).',
    '5. Judgment Calibration (Ericsson / Paul Graham): On judgment_calibration, invite a 1-line personal judgment first, then reveal an expert benchmark.',
    '6. Social Currency & Protégé Effect (Jonah Berger): On brag_card, emit BOTH a lexicon block and a brag block (mode="' +
      preset.bragMode +
      '") AND mirror them in memoryPatch.addLexicon, memoryPatch.addBragCard, and memoryPatch.scheduleReignition (daysFromNow: 3).',
    '7. Co-Planning (LearnLM): On co_plan, emit a co_plan block with 3 distinct exploration angles and set memoryPatch.planUpdate + initial spark node.',
    '',
    '[Learner Context]',
    `- Age Preset: ${preset.label} (${preset.toneGuide})`,
    `- Current Topic: ${session.title}`,
    `- Current Plan: ${session.plan ? `${session.plan.focusAngle} (${session.plan.steps.map((s) => s.label).join(' -> ')})` : 'Not yet co-planned'}`,
    `- Target Pedagogical Move for this turn: ${targetMove}`,
    blueprintSection,
    '[Strict JSON Output Schema]',
    '{',
    '  "move": "' + targetMove + '",',
    '  "replyText": "짧고 흥미로운 한국어 멘토 응답 (최대 ' + preset.maxSentences + '문장)",',
    '  "blocks": [ /* 1-2 blocks matching targetMove: co_plan | predict | contrast | lexicon | calibration | brag */ ],',
    '  "branchHooks": [ { "id": "h1", "label": "원탭으로 누를 다음 호기심 질문", "tease": "짧은 힌트" } ],',
    '  "memoryPatch": {',
    '    "planUpdate": { "topicTitle": "...", "focusAngle": "...", "steps": [{ "id": "s1", "label": "...", "status": "done|active|pending" }] },',
    '    "addNodes": [{ "id": "node-unique", "label": "핵심 개념", "summary": "한 줄 요약", "kind": "spark|concept|contrast|insight" }],',
    '    "addEdges": [{ "id": "edge-unique", "fromNodeId": "...", "toNodeId": "...", "relation": "관계" }],',
    '    "addLexicon": [{ "broadCategory": "...", "axis": "...", "term": "...", "meaning": "..." }],',
    '    "addBragCard": { "mode": "' + preset.bragMode + '", "headline": "...", "script": "...", "answerReveal": "..." },',
    '    "scheduleReignition": { "prompt": "3일 뒤 다시 꺼내볼 질문", "daysFromNow": 3 }',
    '  }',
    '}',
    'Return ONLY valid JSON with no markdown fences or extra text.',
  ].join('\n');
}
