import { AUDIENCE_CONFIG, inferAudienceHeuristic } from '../pedagogy/policy.ts';
import type {
  AgentTurnInput,
  AgentTurnResponseWithMeta,
  LLMProvider,
  TurnStreamHooks,
} from '../protocol/types.ts';

function extractTopicKeyword(raw: string): string {
  const cleaned = raw
    .replace(/[?!.]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '오늘의 호기심';
  if (cleaned.length <= 22) return cleaned;
  const sliced = cleaned.slice(0, 22);
  const lastSpace = sliced.lastIndexOf(' ');
  return lastSpace > 8 ? sliced.slice(0, lastSpace) : sliced;
}

function shortPhrase(raw: string, maxLen = 12): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return lastSpace > 3 ? sliced.slice(0, lastSpace).trim() : sliced.trim();
}

/**
 * Domain-agnostic local POC simulator (M1).
 * Works for ANY arbitrary topic or image prompt without hardcoding any domain.
 * Replaced in M2 by HttpAgentProvider -> Netlify AI Gateway.
 */
export class LocalPocProvider implements LLMProvider {
  readonly id = 'local-poc-simulator';

  async generateTurn(
    input: AgentTurnInput,
    _hooks?: TurnStreamHooks,
  ): Promise<AgentTurnResponseWithMeta> {
    const topic = extractTopicKeyword(input.session.title || input.userText);
    const inferredAudience =
      input.session.messages.length <= 1
        ? inferAudienceHeuristic(input.userText)
        : input.session.inferredAudience;
    const audienceMeta = AUDIENCE_CONFIG[inferredAudience];
    const isKid = inferredAudience === 'child';
    const hasVideo = Boolean(input.videoKeyframes?.frames?.length);
    const frameCount = input.videoKeyframes?.frames?.length ?? 0;

    const sid = input.sessionId;
    const sparkNodeId = `node-${sid}-spark`;
    const turnCount = input.session.messages.filter((m) => m.role === 'agent').length + 1;
    const localRouting = {
      tier: input.routingHint?.tier ?? (hasVideo ? 'frontier' : 'lite'),
      model: 'local-poc-simulator',
      source: hasVideo ? ('video_cascade' as const) : ('local_poc' as const),
      modality: hasVideo
        ? ('video_keyframes' as const)
        : input.image
          ? ('image_capture' as const)
          : ('text' as const),
      needsCascade: hasVideo || Boolean(input.image),
      inferredAudience,
      reason: hasVideo
        ? `영상 ${frameCount}컷 로컬 모션 시뮬레이션`
        : '질문 눈높이 자동 판별 (로컬 POC)',
      recommendedMove: input.targetMove,
    };

    switch (input.targetMove) {
      case 'co_plan': {
        return {
          move: 'co_plan',
          replyText: hasVideo
            ? isKid
              ? `영상에서 핵심 동작 ${frameCount}컷을 뽑아봤어! 어느 부분부터 같이 살펴볼까?`
              : `영상에서 추출한 핵심 동작 ${frameCount}컷을 확인했습니다. 어느 관점부터 코칭을 시작할까요?`
            : isKid
              ? `오, "${topic}" 정말 재밌는 호기심이야! 길게 외우지 말고 1분만 같이 탐험해 볼까? 어느 쪽부터 파고들고 싶어?`
              : `"${topic}" 아주 좋은 출발점입니다. 백과사전처럼 늘어놓기보다, 딱 하나만 눌러서 지금 가장 당기는 각도로 1분 탐구를 시작해 보시죠.`,
          blocks: [
            {
              type: 'co_plan',
              question: isKid ? '어떤 코스로 탐험할까?' : '함께 세울 첫 탐구 방향을 골라 주세요',
              options: [
                {
                  id: 'angle-why',
                  label: isKid ? '숨은 원리 추리하기' : '핵심 원리 한 방에 꿰기',
                  hook: isKid
                    ? '3초 직관 퀴즈로 반전 비밀 찾기'
                    : '직관과 다른 반전 포인트부터 짚기',
                  recommendedTier: 'mid',
                  recommendedMove: 'predict_before_reveal',
                },
                {
                  id: 'angle-contrast',
                  label: isKid ? '비슷한 둘 비교하기' : '결정적 차이 비교 안목',
                  hook: isKid
                    ? '헷갈리는 짝꿍을 나란히 놓고 구분하기'
                    : '고수만 보는 1가지 구분 기준 익히기',
                  recommendedTier: 'frontier',
                  recommendedMove: 'contrast_cases',
                },
                {
                  id: 'angle-flex',
                  label: isKid ? '가족한테 낼 퀴즈 만들기' : '바로 써먹는 한 마디 뽐내기',
                  hook: isKid
                    ? '오늘 저녁에 바로 낼 반전 문제 얻기'
                    : '대화에서 자연스럽게 꺼낼 핵심 어휘 챙기기',
                  recommendedTier: 'lite',
                  recommendedMove: 'brag_card',
                },
              ],
            },
          ],
          branchHooks: [
            {
              id: 'hook-surprise',
              label: isKid ? '가장 신기한 반전부터 알려줘' : '사람들이 가장 많이 오해하는 포인트는?',
              tease: '직관 깨기',
              recommendedTier: 'mid',
              recommendedMove: 'predict_before_reveal',
            },
            {
              id: 'hook-compare',
              label: isKid ? '비슷한 다른 거랑 비교해 줘' : '비슷한 개념과 딱 한 줄로 구분하면?',
              tease: '대조 안목',
              recommendedTier: 'frontier',
              recommendedMove: 'contrast_cases',
            },
          ],
          memoryPatch: {
            planUpdate: {
              topicTitle: topic,
              focusAngle: '탐구 방향 합의 중',
              steps: [
                { id: 's1', label: '3초 직관 예측', status: 'active' },
                { id: 's2', label: '대조 사례로 눈 뜨기', status: 'pending' },
                { id: 's3', label: isKid ? '가족 퀴즈 카드 획득' : '어휘·한 마디 뽐내기', status: 'pending' },
              ],
            },
            addNodes: [
              {
                id: sparkNodeId,
                label: topic,
                summary: hasVideo
                  ? `영상 키프레임(${frameCount}컷) 트리거로 시작한 호기심`
                  : input.image
                    ? `사진 트리거(${input.image.name})로 시작한 호기심`
                    : '생활 속 호기심에서 출발한 첫 질문',
                kind: 'spark',
              },
            ],
          },
          _meta: { provider: this.id, model: 'local-poc-simulator', routing: localRouting },
        };
      }

      case 'predict_before_reveal': {
        const conceptNodeId = `node-${sid}-predict-${turnCount}`;
        return {
          move: 'predict_before_reveal',
          replyText: isKid
            ? `좋아! 답을 바로 알려주면 금방 까먹거든. "${topic}"에서 진짜 핵심을 3초만 찍어볼래? 틀려도 완전 괜찮아!`
            : `정답을 바로 듣기 전에 3초만 직관으로 찍어보시죠. "${topic}"에서 초보와 고수의 시선이 가장 크게 갈리는 지점입니다.`,
          blocks: [
            {
              type: 'predict',
              prompt: isKid
                ? `"${topic}"의 진짜 비밀은 어느 쪽에 가까울까?`
                : `"${topic}"을(를) 제대로 구분할 때 더 결정적인 요소는 무엇일까요?`,
              options: [
                {
                  id: 'opt-surface',
                  label: isKid ? '겉으로 보이는 크기나 색깔' : '겉으로 드러난 스펙·이름표',
                },
                {
                  id: 'opt-mechanism',
                  label: isKid ? '안에서 일어나는 숨은 변화와 과정' : '만들어지는 과정과 조건의 미세한 차이',
                },
                {
                  id: 'opt-random',
                  label: isKid ? '그냥 우연히 그렇게 된 것' : '취향이라 기준이 전혀 없음',
                },
              ],
              correctOptionId: 'opt-mechanism',
              twistExplanation: isKid
                ? `빙고! 겉모습보다 "안에서 어떤 변화가 일어나는지"를 보면 "${topic}"의 비밀이 한 번에 풀려. 이제 비슷한 친구랑 나란히 비교해 보면 눈이 번쩍 뜨일 거야!`
                : `핵심을 짚으셨습니다. "${topic}"에서 안목이 갈리는 지점은 겉의 라벨이 아니라 과정·조건이 만드는 구조적 차이입니다. 바로 대조 사례로 눈을 맞춰보시죠.`,
            },
          ],
          branchHooks: [
            {
              id: 'hook-to-contrast',
              label: isKid ? '비슷한 짝꿍이랑 나란히 비교해 볼래!' : '비슷한 2가지를 나란히 대조해 보기',
              tease: '다음 단계',
            },
            {
              id: 'hook-real-example',
              label: isKid ? '우리 주변에서 찾을 수 있는 예시는?' : '실제 생활에서 바로 확인하는 방법',
              tease: '실전 연결',
            },
          ],
          memoryPatch: {
            planUpdate: {
              topicTitle: topic,
              focusAngle: input.userText.slice(0, 28),
              steps: [
                { id: 's1', label: '3초 직관 예측', status: 'done' },
                { id: 's2', label: '대조 사례로 눈 뜨기', status: 'active' },
                { id: 's3', label: isKid ? '가족 퀴즈 카드 획득' : '어휘·한 마디 뽐내기', status: 'pending' },
              ],
            },
            addNodes: [
              {
                id: conceptNodeId,
                label: '핵심 원리·반전',
                summary: `"${topic}"의 겉모습 너머 구조적 메커니즘 포착`,
                kind: 'concept',
              },
            ],
            addEdges: [
              {
                id: `edge-${sparkNodeId}-${conceptNodeId}`,
                fromNodeId: sparkNodeId,
                toNodeId: conceptNodeId,
                relation: '직관 예측',
              },
            ],
          },
          _meta: { provider: this.id, model: 'local-poc-simulator', routing: localRouting },
        };
      }

      case 'contrast_cases': {
        const contrastNodeId = `node-${sid}-contrast-${turnCount}`;
        return {
          move: 'contrast_cases',
          replyText: isKid
            ? `사람 눈은 하나만 볼 때보다 둘을 나란히 놓을 때 차이를 10배 잘 찾아내! "${topic}"의 결정적 차이 표를 딱 10초만 봐봐.`
            : `지각 학습 연구(Gibson·Schwartz)에 따르면, 안목은 설명을 외울 때가 아니라 비슷한 대상을 나란히 대조할 때 생깁니다.`,
          blocks: [
            {
              type: 'contrast',
              title: `${topic} 핵심 대조표`,
              items: ['일반적 인식 (입문)', '구조적 차이 (안목)'],
              rows: [
                {
                  dimension: '관찰 포인트',
                  values: ['결과나 이름만 기억', '과정·조건의 차이를 포착'],
                },
                {
                  dimension: '표현 어휘',
                  values: ['"좋다 / 신기하다"', '원인과 감각을 구분해 설명'],
                },
                {
                  dimension: '다음 선택',
                  values: ['추천에 의존', '내 기준을 세워 직접 선택'],
                },
              ],
              keyTakeaway: isKid
                ? `"${topic}"을 볼 때 "왜 이렇게 달라졌지?" 한 번만 더 물으면 진짜 전문가가 돼!`
                : `핵심은 단 하나: "${topic}"에서 결과보다 조건의 차이를 먼저 보는 습관이 취향의 출발점입니다.`,
            },
            {
              type: 'media',
              title: '함께 보면 좋은 자료',
              items: [
                {
                  kind: 'video',
                  title: `${topic} 핵심 정리 영상`,
                  subtitle: '유튜브에서 짧은 해설 영상으로 바로 확인',
                  url: `https://www.youtube.com/results?search_query=${encodeURIComponent(topic)}`,
                  sourceLabel: 'YouTube',
                },
              ],
            },
          ],
          branchHooks: [
            {
              id: 'hook-get-brag',
              label: isKid ? '가족한테 낼 반전 퀴즈 카드 받기!' : '핵심 어휘 + 한 마디 뽐내기 카드 받기',
              tease: '보상 획득',
            },
            {
              id: 'hook-deeper-branch',
              label: isKid ? '여기서 더 신기한 가지로 뻗어가기' : '한 단계 더 깊은 예외 사례 파고들기',
              tease: '심화 가지',
            },
          ],
          memoryPatch: {
            planUpdate: {
              topicTitle: topic,
              focusAngle: input.session.plan?.focusAngle ?? '대조 안목 훈련',
              steps: [
                { id: 's1', label: '3초 직관 예측', status: 'done' },
                { id: 's2', label: '대조 사례로 눈 뜨기', status: 'done' },
                { id: 's3', label: isKid ? '가족 퀴즈 카드 획득' : '어휘·한 마디 뽐내기', status: 'active' },
              ],
            },
            addNodes: [
              {
                id: contrastNodeId,
                label: '결정적 대조 기준',
                summary: '입문 시선 vs 안목 시선의 구조적 차이 정리',
                kind: 'contrast',
              },
            ],
            addEdges: [
              {
                id: `edge-${sparkNodeId}-${contrastNodeId}`,
                fromNodeId: sparkNodeId,
                toNodeId: contrastNodeId,
                relation: '대조 분화',
              },
            ],
          },
          _meta: { provider: this.id, model: 'local-poc-simulator', routing: localRouting },
        };
      }

      case 'brag_card': {
        const insightNodeId = `node-${sid}-insight-${turnCount}`;
        const bragMode = audienceMeta.bragMode;
        const lexiconEntry = {
          broadCategory: '관찰·안목',
          axis: '구조적 분화',
          term: `${shortPhrase(topic, 12)} 기준축`,
          meaning: `"${topic}"의 핵심을 막연한 느낌이 아니라 조건과 원리의 차이로 구분하는 나만의 기준`,
        };

        const bragBlock =
          bragMode === 'reverse_quiz'
            ? {
                type: 'brag' as const,
                mode: 'reverse_quiz' as const,
                headline: '오늘 가족·친구한테 바로 내볼 반전 퀴즈',
                script: `"${topic}"에서 겉모습 말고 진짜 비밀이 뭔지 맞춰볼래?`,
                answerReveal: '정답은 겉모습이 아니라 안에서 일어나는 과정과 조건의 차이야!',
              }
            : {
                type: 'brag' as const,
                mode: 'flex_line' as const,
                headline: '대화에서 자연스럽게 꺼내는 한 마디',
                script: `"${topic}" 이야기는 겉의 이름보다 과정과 조건의 차이를 볼 때 훨씬 재밌어지더라고요.`,
              };

        return {
          move: 'brag_card',
          replyText: isKid
            ? `오늘 탐험 미션 성공! 방금 배운 걸 엄마·아빠나 친구한테 퀴즈로 내면 진짜 오래 기억나. 아래 카드 눌러서 바로 써먹어 봐!`
            : `오늘 1분 탐구의 핵심 어휘와 바로 써먹을 수 있는 한 마디를 도감에 저장했습니다. 남에게 한 번만 이야기해 보면 기억이 완전히 내 것이 됩니다.`,
          blocks: [
            {
              type: 'lexicon',
              entries: [lexiconEntry],
            },
            bragBlock,
          ],
          branchHooks: [
            {
              id: 'hook-calibrate',
              label: isKid ? '내 생각 한 줄 남기고 전문가랑 비교하기' : '내 판단 1줄 남기고 기준과 대조하기',
              tease: '안목 보정',
            },
            {
              id: 'hook-new-angle',
              label: isKid ? '다른 궁금증 가지로 더 뻗어볼래!' : '연결되는 다음 호기심 가지로 확장',
              tease: '브랜치 확장',
            },
          ],
          memoryPatch: {
            planUpdate: {
              topicTitle: topic,
              focusAngle: input.session.plan?.focusAngle ?? '안목 정착 완료',
              steps: [
                { id: 's1', label: '3초 직관 예측', status: 'done' },
                { id: 's2', label: '대조 사례로 눈 뜨기', status: 'done' },
                { id: 's3', label: isKid ? '가족 퀴즈 카드 획득' : '어휘·한 마디 뽐내기', status: 'done' },
              ],
            },
            addNodes: [
              {
                id: insightNodeId,
                label: isKid ? '가족 퀴즈 카드' : '어휘·한 마디 카드',
                summary: bragBlock.script,
                kind: 'insight',
              },
            ],
            addEdges: [
              {
                id: `edge-${sparkNodeId}-${insightNodeId}`,
                fromNodeId: sparkNodeId,
                toNodeId: insightNodeId,
                relation: '도감 정착',
              },
            ],
            addLexicon: [lexiconEntry],
            addBragCard: {
              mode: bragBlock.mode,
              headline: bragBlock.headline,
              script: bragBlock.script,
              answerReveal: bragBlock.answerReveal,
            },
            scheduleReignition: {
              prompt: isKid
                ? `3일 전 탐험한 "${topic}" 기억나? 가족한테 퀴즈 내봤어?`
                : `지난번 탐구한 "${topic}"을(를) 실제 생활에서 마주친 적 있으신가요? 한 단계 더 파볼까요?`,
              daysFromNow: 3,
            },
          },
          _meta: { provider: this.id, model: 'local-poc-simulator', routing: localRouting },
        };
      }

      default: {
        return {
          move: 'judgment_calibration',
          replyText: isKid
            ? `이제 네가 직접 판단해 볼 차례야! "${topic}"에 대해 네 생각을 딱 한 줄만 적어주면, 고수 기준이랑 나란히 비교해 줄게.`
            : `취향은 직접 판단을 내려볼 때 가장 빠르게 자랍니다. "${topic}"에 대한 본인만의 기준을 짧게 한 줄 남겨보시겠어요?`,
          blocks: [
            {
              type: 'calibration',
              prompt: isKid
                ? `"${topic}"을(를) 볼 때 나는 앞으로 무엇을 제일 먼저 볼까?`
                : `"${topic}"을(를) 다음에 접할 때 가장 먼저 확인해 보고 싶은 기준 1가지는?`,
              placeholder: isKid
                ? '예: 겉모습 말고 어떻게 만들어졌는지 볼래!'
                : '예: 이름표보다 과정과 조건의 차이를 먼저 확인해 보기',
              benchmark: isKid
                ? '고수 기준: 좋은 탐험가는 "예쁘다/재밌다"에서 멈추지 않고 "왜 다를까?"를 한 번 더 짚어봐!'
                : '전문가 기준: 막연한 호불호를 1가지 구체적 관찰 축으로 언어화하는 순간, 안목이 축적되기 시작합니다.',
            },
          ],
          branchHooks: [
            {
              id: 'hook-next-predict',
              label: isKid ? '새로운 반전 퀴즈 하나 더!' : '관련된 다음 반전 포인트 파고들기',
              tease: '심화 이어가기',
            },
            {
              id: 'hook-cross-domain',
              label: isKid ? '이 원리가 숨어있는 다른 분야 찾기' : '이 구조가 통하는 다른 취향 영역 연결',
              tease: '도메인 연결',
            },
          ],
          memoryPatch: {
            preferredDeliverySignal: 'action',
          },
          _meta: { provider: this.id, model: 'local-poc-simulator', routing: localRouting },
        };
      }
    }
  }
}
