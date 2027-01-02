export type AudienceLevel = 'child' | 'teen' | 'adult';

export type PedagogicalMove =
  | 'co_plan'
  | 'predict_before_reveal'
  | 'contrast_cases'
  | 'lexicon_extract'
  | 'judgment_calibration'
  | 'brag_card'
  | 're_ignite';

export type DeliveryPreference = 'balanced' | 'contrast' | 'quiz' | 'action';

export type ModelTier = 'lite' | 'mid' | 'frontier';

export type InputModality =
  | 'text'
  | 'image_capture'
  | 'image_aesthetic'
  | 'video_keyframes';

export type RoutingSource =
  | 'frontier_lookahead'
  | 'micro_ai_classifier'
  | 'video_cascade'
  | 'local_poc';

export interface RoutingHint {
  tier: ModelTier;
  move?: PedagogicalMove;
  source: 'frontier_lookahead';
}

export interface RoutingDecision {
  tier: ModelTier;
  model: string;
  source: RoutingSource;
  modality: InputModality;
  needsCascade: boolean;
  reason: string;
  inferredAudience: AudienceLevel;
  recommendedMove?: PedagogicalMove;
}

export interface VideoKeyframe {
  timestampSec: number;
  mimeType: string;
  dataUrl: string;
}

export interface VideoKeyframesAttachment {
  name: string;
  durationSec: number;
  frames: VideoKeyframe[];
}

export interface LearnerProfile {
  learnerId: string;
  defaultAudience: AudienceLevel;
  inferredDepth: 'intro' | 'explorer' | 'connoisseur';
  preferredDelivery: DeliveryPreference;
  streakDays: number;
  totalMicroDives: number;
  lastActiveDate: string | null; // YYYY-MM-DD
}

export interface PastInterestSummary {
  sessionId: string;
  title: string;
  updatedAtIso: string;
  audience: AudienceLevel;
  keyTerms: string[];
  concepts: string[];
}

export interface ReplyReference {
  kind: 'media' | 'message';
  title: string;
  url?: string;
  sourceLabel?: string;
  snippet?: string;
}

/**
 * Optional extensible contract for future C2C / master mentor packs
 * (e.g., sommelier, sports coach, curator). Open-domain exploration works with none.
 */
export interface DomainBlueprint {
  id: string;
  name: string;
  creator: string;
  lensPrompts: string[];
  contrastAxes: string[];
  actionLinks?: { label: string; url: string }[];
}

export interface PlanStep {
  id: string;
  label: string;
  status: 'pending' | 'active' | 'done';
}

export interface LearningPlan {
  topicTitle: string;
  focusAngle: string;
  steps: PlanStep[];
}

export interface KnowledgeNode {
  id: string;
  sessionId: string;
  label: string;
  summary: string;
  kind: 'spark' | 'concept' | 'contrast' | 'insight';
  createdAtIso: string;
}

export interface KnowledgeEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  relation: string;
}

export interface LexiconEntry {
  id: string;
  sessionId: string;
  topicTitle: string;
  broadCategory: string;
  axis: string;
  term: string;
  meaning: string;
  createdAtIso: string;
}

export interface BragCard {
  id: string;
  sessionId: string;
  topicTitle: string;
  mode: 'flex_line' | 'reverse_quiz';
  headline: string;
  script: string;
  answerReveal?: string;
  createdAtIso: string;
}

export interface ReignitionItem {
  id: string;
  sessionId: string;
  topicTitle: string;
  prompt: string;
  dueAtIso: string;
  completed: boolean;
}

export interface CoPlanOption {
  id: string;
  label: string;
  hook: string;
  recommendedTier?: ModelTier;
  recommendedMove?: PedagogicalMove;
}

export interface CoPlanBlock {
  type: 'co_plan';
  question: string;
  options: CoPlanOption[];
}

export interface PredictOption {
  id: string;
  label: string;
}

export interface PredictBlock {
  type: 'predict';
  prompt: string;
  options: PredictOption[];
  correctOptionId: string;
  twistExplanation: string;
}

export interface ContrastRow {
  dimension: string;
  values: string[];
}

export interface ContrastBlock {
  type: 'contrast';
  title: string;
  items: string[];
  rows: ContrastRow[];
  keyTakeaway: string;
}

export interface LexiconBlock {
  type: 'lexicon';
  entries: Omit<LexiconEntry, 'id' | 'sessionId' | 'topicTitle' | 'createdAtIso'>[];
}

export interface CalibrationBlock {
  type: 'calibration';
  prompt: string;
  placeholder: string;
  benchmark: string;
}

export interface BragBlock {
  type: 'brag';
  mode: 'flex_line' | 'reverse_quiz';
  headline: string;
  script: string;
  answerReveal?: string;
}

export interface MediaItem {
  kind: 'image' | 'video' | 'link';
  title: string;
  subtitle?: string;
  url: string;
  thumbnailUrl?: string;
  sourceLabel?: string;
  embedVideoId?: string;
}

export interface MediaBlock {
  type: 'media';
  title: string;
  items: MediaItem[];
}

export type InteractiveBlock =
  | CoPlanBlock
  | PredictBlock
  | ContrastBlock
  | LexiconBlock
  | CalibrationBlock
  | BragBlock
  | MediaBlock;

export interface BranchHook {
  id: string;
  label: string;
  tease: string;
  recommendedTier?: ModelTier;
  recommendedMove?: PedagogicalMove;
}

export interface ImageAttachment {
  name: string;
  mimeType: string;
  dataUrl: string;
}

export interface AudioClipAttachment {
  mimeType: string;
  dataUrl: string;
  durationSec?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  image?: ImageAttachment;
  videoKeyframes?: VideoKeyframesAttachment;
  replyTo?: ReplyReference;
  referencedMedia?: ReplyReference[];
  move?: PedagogicalMove;
  routing?: RoutingDecision;
  blocks?: InteractiveBlock[];
  branchHooks?: BranchHook[];
  createdAtIso: string;
}

export interface DeepDiveSession {
  id: string;
  title: string;
  createdAtIso: string;
  updatedAtIso: string;
  inferredAudience: AudienceLevel;
  plan: LearningPlan | null;
  messages: ChatMessage[];
}

export interface AgentWorkspaceState {
  profile: LearnerProfile;
  sessions: DeepDiveSession[];
  activeSessionId: string | null;
  nodes: KnowledgeNode[];
  edges: KnowledgeEdge[];
  lexicon: LexiconEntry[];
  bragCards: BragCard[];
  reignitionQueue: ReignitionItem[];
}

export interface MemoryPatch {
  sessionTitleUpdate?: string;
  planUpdate?: LearningPlan;
  addNodes?: Omit<KnowledgeNode, 'sessionId' | 'createdAtIso'>[];
  addEdges?: KnowledgeEdge[];
  addLexicon?: Omit<LexiconEntry, 'id' | 'sessionId' | 'topicTitle' | 'createdAtIso'>[];
  addBragCard?: Omit<BragCard, 'id' | 'sessionId' | 'topicTitle' | 'createdAtIso'>;
  scheduleReignition?: {
    prompt: string;
    daysFromNow: number;
  };
  preferredDeliverySignal?: DeliveryPreference;
}

export interface AgentTurnInput {
  sessionId: string;
  userText: string;
  image?: ImageAttachment;
  videoKeyframes?: VideoKeyframesAttachment;
  audioClip?: AudioClipAttachment;
  replyTo?: ReplyReference;
  pastInterests?: PastInterestSummary[];
  voiceMode?: boolean;
  selectedOptionId?: string;
  routingHint?: RoutingHint;
  targetMove: PedagogicalMove;
  profile: LearnerProfile;
  session: DeepDiveSession;
  systemPrompt: string;
  blueprint?: DomainBlueprint;
}

export interface AgentTurnOutput {
  move: PedagogicalMove;
  replyText: string;
  blocks: InteractiveBlock[];
  branchHooks: BranchHook[];
  referencedMedia?: ReplyReference[];
  memoryPatch: MemoryPatch;
}

export interface AgentTurnResponseWithMeta extends AgentTurnOutput {
  _meta?: {
    provider?: string;
    model?: string;
    routing?: RoutingDecision;
    transcript?: string;
  };
}

export interface TurnStreamHooks {
  onTextDelta?: (accumulatedText: string) => void;
}

export interface LLMProvider {
  readonly id: string;
  generateTurn(
    input: AgentTurnInput,
    hooks?: TurnStreamHooks,
  ): Promise<AgentTurnResponseWithMeta>;
}

export interface MemoryStore {
  load(): AgentWorkspaceState | null;
  save(state: AgentWorkspaceState): void;
}
