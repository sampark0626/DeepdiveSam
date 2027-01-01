# DeepdiveSam Architecture & Research Foundation

## 1. Product Thesis
DeepdiveSam은 정해진 커리큘럼을 암기하는 교육 앱이 아니라, 생활 속 어떤 호기심(텍스트·사진·경험)에서든 출발해 **AI와 학습 계획을 함께 세우고, 최소한의 마찰로 끝까지 파고들며 나만의 취향(Taste)과 안목(Connoisseurship)을 축적하는 범용 에이전트 앱**이다.

- **도메인 무관(Domain-Agnostic)**: 특정 주제 메뉴에 가두지 않고 열린 호기심 캔버스에서 모든 영역을 동일하게 탐구
- **지속성 최우선(Zero-Friction Continuity)**: 귀찮니즘을 없애는 원탭(1-Tap) 흐름, 3초 반전 흥미, 어딘가에 뽐내고 싶은 사회적 자본(Social Currency) 설계
- **에이전트 앱 지향(Agent-First Separation)**: 현재 웹/모바일 PWA는 얇은 POC 쉘이며, 코어 엔진(`src/agent-core/`)은 React/DOM 의존성 0%의 순수 TypeScript 런타임으로 유지

---

## 2. Research Foundations -> 7 Core Engine Mechanisms

| # | 연구·사례 근거 | 코어 엔진 메커니즘 |
| --- | --- | --- |
| 1 | **George Loewenstein** (정보 격차 이론) · **Manu Kapur** (생산적 실패) · **Harvard AI Tutor RCT** (*Scientific Reports*) | **`Predict-Before-Reveal`**: 정답을 바로 주지 않고 3초 직관 예측 후 반전·핵심 정착 |
| 2 | **Eleanor Gibson** (지각 학습 = 분화) · **Daniel Schwartz** (대조 사례, Contrasting Cases) | **`Contrast Engine`**: 겉보기 유사 사례 2~3개를 나란히 대조해 본질적 차이 1가지를 각인 |
| 3 | **Ann Noble** (Wine Aroma Wheel 3단계 어휘) · **Brian Chesky** (공유 취향 언어) | **`Taste Lexicon`**: 막연한 느낌을 `대분류 -> 세부 축 -> 핵심 어휘` 3단계로 자동 축적 |
| 4 | **Anders Ericsson** (심적 표상·의식적 연습) · **Paul Graham** (취향 = 적극적 판단) | **`Judgment Calibration`**: 내 1줄 판단을 먼저 남긴 뒤 전문가 기준과 비교해 오차 보정 |
| 5 | **Robert & Elizabeth Bjork** (바람직한 어려움: Spacing & Interleaving) | **`Memory Graph + Spaced Re-ignition`**: 대화 로그 대신 개념·어휘 그래프 저장, 3일/7일 시차 재점화 및 이종 주제 연결 |
| 6 | **Google DeepMind LearnLM** · **Multi-Agent Tutoring** (*DeepTutor* 등) | **`Co-Planning + Role-Separated Core`**: 사용자와 탐구 방향을 공동 합의하고 연령·반응에 따라 교육 전략 동적 선택 |
| 7 | **BJ Fogg** (행동 모델) · **Jonah Berger** (Social Currency) · **Protégé Effect** | **`Zero-Friction 1-Tap + Brag / Reverse-Quiz`**: 타이핑 부담 제거, 어른용 "한 마디 뽐내기"·아이용 "가족에게 퀴즈 내기" 카드 즉시 생성 |

---

## 3. Decoupled Agent-First Architecture

```text
src/
├── agent-core/          # 순수 TypeScript 코어 엔진 (React/DOM/localStorage 의존성 0%)
│   ├── protocol/        # UI 독립 계약 (TurnInput, AgentTurnOutput, InteractiveBlock, MemoryPatch)
│   ├── pedagogy/        # 7대 메커니즘 정책, 연령 4단 프리셋, 동적 전략 선택, LLM 시스템 프롬프트
│   ├── memory/          # 불변 상태 리듀서 (지식 그래프, 어휘집, 뽐내기 도감, 재점화 큐, 연속 기록)
│   ├── providers/       # LLMProvider 어댑터 (localPocProvider, httpProvider -> 추후 네이티브 교체)
│   └── runtime/         # DeepDiveAgent 오케스트레이터
└── web-poc/             # 모바일 퍼스트 PWA 얇은 POC 쉘 (추후 iOS/Android/음성 에이전트로 교체 가능)
```

향후 **DomainBlueprint** 계약을 통해 소믈리에·축구 숨은 고수·큐레이터 등의 C2C 탐구 팩을 엔진 수정 없이 플러그인 형태로 확장할 수 있다.

---

## 4. Dynamic Multimodal AI Routing
규칙 기반 `if/else` 라우팅을 제거하고, **프런티어 선행 설계(Lookahead) + 초경량 AI 동적 판별기 + 2단 비전/영상 캐스케이드** 구조로 크레딧 효율과 안목 품질을 동시에 확보한다.

| 경로 | 조건 | 동작 | 기본 모델 (Netlify AI Gateway) |
| --- | --- | --- | --- |
| **Frontier Lookahead** | 프런티어가 제안한 원탭 옵션 클릭 (신규 미디어 없음) | 추가 판별 호출 0회로 미리 지정된 `recommendedTier` 직행 | `lite` / `mid` / `frontier` |
| **Micro-AI Classifier** | 돌발 자유 질문 또는 사진/캡처 첨부 | 초경량 AI가 `tier`, `modality`, `needsCascade`, `inferredAudience`(눈높이·말투 자동 추론), `recommendedMove` 동적 판별 | `gemini-3.1-flash-lite` |
| **OCR 2-Stage Cascade** | 라벨·책·캡처(`image_capture` + `needsCascade`) | 1단계 `lite`가 구조화 텍스트 추출 -> 2단계 목표 티어는 텍스트만 수신 | `gemini-3.1-flash-lite` -> 목표 모델 |
| **Video Keyframe Cascade** | 짧은 운동·취미 영상 첨부(기기 내 6프레임 추출) | 1단계 `mid`가 연속 동작 관찰 -> 2단계 `frontier`가 대조 피드백·1분 교정 드릴 제시 | `gemini-3-flash-preview` -> `gemini-3.1-pro-preview` |
| **Aesthetic Direct** | 구도·질감·미감 사진(`image_aesthetic`) | 원본 이미지를 프런티어에 직접 전달 | `gemini-3.1-pro-preview` |

---

## 5. Milestones
- **M1 (Done)**: 범용 `agent-core` 엔진 + 단위 테스트 + 얇은 모바일 POC 쉘
- **M2 (Done)**: `netlify/functions/agent-turn.mts` + **Netlify AI Gateway** 연결 + 동적 멀티모달 AI 라우팅(Lookahead · Micro-AI · 2단 비전/영상 캐스케이드) + 기기 내 영상 키프레임 추출
- **M3 (Next)**: 능동 재점화 푸시, 크로스 도메인 연결, Netlify DB/Blobs 가족 동기화, 부모용 주간 호기심 리포트, C2C Blueprint 규격 확정
