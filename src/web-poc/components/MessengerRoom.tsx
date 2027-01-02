import {
  ArrowRight,
  ArrowUpRight,
  Camera,
  CornerDownRight,
  ExternalLink,
  Mic,
  Send,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  OPEN_STARTER_HINTS,
  type DeepDiveSession,
  type ImageAttachment,
  type ReplyReference,
  type RoutingHint,
  type VideoKeyframesAttachment,
} from '../../agent-core/index.ts';
import { resizeImageFile } from '../utils/imageResize.ts';
import { extractVideoKeyframes } from '../utils/videoKeyframes.ts';
import { InteractiveBlockView } from './InteractiveBlockView.tsx';

interface MessengerRoomProps {
  session: DeepDiveSession | null;
  busy: boolean;
  streamingText: string;
  pendingUserText: string | null;
  pendingReplyTo?: ReplyReference | null;
  replyTo: ReplyReference | null;
  isListening: boolean;
  interimText: string;
  noticeText: string | null;
  onDismissNotice: () => void;
  onSetReplyTo: (ref: ReplyReference) => void;
  onClearReplyTo: () => void;
  onSendMessage: (
    text: string,
    options?: {
      optionId?: string;
      routingHint?: RoutingHint;
      replyTo?: ReplyReference;
      image?: ImageAttachment;
      videoKeyframes?: VideoKeyframesAttachment;
    },
  ) => void;
  onToggleMic: () => void;
  onSpeakMessage: (text: string) => void;
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function MessengerRoom({
  session,
  busy,
  streamingText,
  pendingUserText,
  pendingReplyTo,
  replyTo,
  isListening,
  interimText,
  noticeText,
  onDismissNotice,
  onSetReplyTo,
  onClearReplyTo,
  onSendMessage,
  onToggleMic,
  onSpeakMessage,
}: MessengerRoomProps) {
  const [draft, setDraft] = useState('');
  const [image, setImage] = useState<ImageAttachment | undefined>(undefined);
  const [videoKeyframes, setVideoKeyframes] = useState<VideoKeyframesAttachment | undefined>(
    undefined,
  );
  const [extractingVideo, setExtractingVideo] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const lastAgentMsg = session
    ? [...session.messages].reverse().find((m) => m.role === 'agent')
    : undefined;
  const quickHooks = lastAgentMsg?.branchHooks ?? [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [session?.messages.length, busy, streamingText]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaError(null);
    e.target.value = '';

    if (file.type.startsWith('video/')) {
      setExtractingVideo(true);
      setImage(undefined);
      try {
        setVideoKeyframes(await extractVideoKeyframes(file));
      } catch (err) {
        setMediaError(
          err instanceof Error ? err.message : '영상 프레임을 추출하지 못했습니다.',
        );
      } finally {
        setExtractingVideo(false);
      }
      return;
    }

    setVideoKeyframes(undefined);
    setImage(await resizeImageFile(file));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if ((!draft.trim() && !image && !videoKeyframes) || busy || extractingVideo) return;
    const fallback = videoKeyframes
      ? `${videoKeyframes.name} 동작을 봐줘`
      : `${image?.name ?? '사진'} 이거 궁금해`;
    onSendMessage(draft.trim() || fallback, {
      image,
      videoKeyframes,
      replyTo: replyTo ?? undefined,
    });
    setDraft('');
    setImage(undefined);
    setVideoKeyframes(undefined);
  };

  const canSend = Boolean(draft.trim() || image || videoKeyframes);

  const greetingText =
    '안녕하세요, 샘입니다. 궁금한 한 마디나 사진, 짧은 영상 편하게 보내주시면 질문 눈높이에 맞춰 1분씩 재밌게 파고들어 드릴게요.';

  return (
    <>
      {session?.plan && (
        <div className="plan-strip" aria-label="함께 세운 탐구 흐름">
          <strong>함께 세운 흐름:</strong>
          {session.plan.steps.map((step) => (
            <span
              key={step.id}
              className={`plan-step ${
                step.status === 'active'
                  ? 'plan-step-active'
                  : step.status === 'done'
                    ? 'plan-step-done'
                    : ''
              }`}
            >
              {step.label}
            </span>
          ))}
        </div>
      )}

      <div className="chat-scroll" aria-label="대화 내용">
        <span className="day-divider">
          {session ? session.title : '오늘의 탐구 톡방'}
        </span>

        {!session ? (
          <>
            <div className="msg-row-mentor">
              <div className="mentor-avatar mentor-avatar-sm" aria-hidden="true">
                S
              </div>
              <div className="msg-mentor-col">
                <span className="msg-sender-line">샘</span>
                <div className="bubble-mentor-wrap">
                  <div className="bubble-mentor">
                    <p>{greetingText}</p>
                  </div>
                  <button
                    type="button"
                    className="replay-audio-btn"
                    onClick={() => onSpeakMessage(greetingText)}
                    aria-label="인사말 음성으로 듣기"
                  >
                    <Volume2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            <div className="starter-bubbles">
              {OPEN_STARTER_HINTS.map((hint) => (
                <button
                  key={hint}
                  type="button"
                  className="starter-bubble-btn"
                  disabled={busy}
                  onClick={() => onSendMessage(hint)}
                >
                  <span>{hint}</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          </>
        ) : (
          session.messages.map((msg) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="msg-row-user">
                <span className="bubble-meta">{formatTime(msg.createdAtIso)}</span>
                <div className="bubble-user">
                  {msg.replyTo && (
                    <div className="bubble-quote-user">
                      <CornerDownRight size={12} aria-hidden="true" />
                      <span>{msg.replyTo.title}</span>
                    </div>
                  )}
                  {msg.image && (
                    <img
                      src={msg.image.dataUrl}
                      alt={msg.image.name}
                      style={{
                        maxWidth: '100%',
                        maxHeight: 160,
                        borderRadius: 10,
                        display: 'block',
                        marginBottom: 6,
                      }}
                    />
                  )}
                  {msg.videoKeyframes && (
                    <div className="keyframe-strip" style={{ marginBottom: 6 }}>
                      {msg.videoKeyframes.frames.map((frame, idx) => (
                        <img
                          key={`${frame.timestampSec}-${idx}`}
                          src={frame.dataUrl}
                          alt={`${frame.timestampSec}초 프레임`}
                          className="keyframe-thumb"
                        />
                      ))}
                    </div>
                  )}
                  <span>{msg.text}</span>
                </div>
              </div>
            ) : (
              <div key={msg.id} className="msg-row-mentor">
                <div className="mentor-avatar mentor-avatar-sm" aria-hidden="true">
                  S
                </div>
                <div className="msg-mentor-col">
                  <span className="msg-sender-line">샘</span>
                  <div className="bubble-mentor-wrap">
                    <div className="bubble-mentor">
                      <p>{msg.text}</p>
                    </div>
                    <div className="bubble-meta">
                      <button
                        type="button"
                        className="replay-audio-btn"
                        onClick={() => onSpeakMessage(msg.text)}
                        aria-label="이 답변 음성으로 듣기"
                      >
                        <Volume2 size={14} aria-hidden="true" />
                      </button>
                      <span>{formatTime(msg.createdAtIso)}</span>
                    </div>
                  </div>
                  {msg.referencedMedia && msg.referencedMedia.length > 0 && (
                    <div className="mentor-ref-chips" aria-label="위 자료 참고">
                      {msg.referencedMedia.map((ref) =>
                        ref.url ? (
                          <a
                            key={ref.url}
                            href={ref.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mentor-ref-chip"
                          >
                            <CornerDownRight size={13} aria-hidden="true" />
                            <span>위 자료: {ref.title}</span>
                            <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        ) : null,
                      )}
                    </div>
                  )}
                  {msg.blocks?.map((block, idx) => (
                    <InteractiveBlockView
                      key={`${msg.id}-b-${idx}`}
                      block={block}
                      disabled={busy}
                      onQuickAction={(text, optId, routingHint) =>
                        onSendMessage(text, { optionId: optId, routingHint })
                      }
                      onReplyToMedia={(ref) => {
                        onSetReplyTo(ref);
                        inputRef.current?.focus();
                      }}
                    />
                  ))}
                </div>
              </div>
            ),
          )
        )}

        {busy && pendingUserText && (
          <div className="msg-row-user">
            <div className="bubble-user">
              {pendingReplyTo && (
                <div className="bubble-quote-user">
                  <CornerDownRight size={12} aria-hidden="true" />
                  <span>{pendingReplyTo.title}</span>
                </div>
              )}
              <span>{pendingUserText}</span>
            </div>
          </div>
        )}

        {busy && (
          <div className="msg-row-mentor" role="status" aria-label="샘이 답변 작성 중">
            <div className="mentor-avatar mentor-avatar-sm" aria-hidden="true">
              S
            </div>
            <div className="msg-mentor-col">
              <span className="msg-sender-line">샘</span>
              <div className="bubble-mentor">
                {streamingText ? (
                  <p>{streamingText}</p>
                ) : (
                  <div className="typing-dots">
                    <span className="typing-dot" />
                    <span className="typing-dot" />
                    <span className="typing-dot" />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      <div className="messenger-dock">
        {quickHooks.length > 0 && (
          <div className="quick-replies-rail" aria-label="원탭 이어가기">
            {quickHooks.map((hook) => (
              <button
                key={hook.id}
                type="button"
                className="quick-reply-btn"
                disabled={busy}
                onClick={() =>
                  onSendMessage(hook.label, {
                    optionId: hook.id,
                    routingHint: hook.recommendedTier
                      ? {
                          tier: hook.recommendedTier,
                          move: hook.recommendedMove,
                          source: 'frontier_lookahead',
                        }
                      : undefined,
                  })
                }
              >
                <span>{hook.label}</span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {(noticeText || mediaError) && (
          <div className="brag-actions">
            <p className="inline-notice">{mediaError ?? noticeText}</p>
            <button
              type="button"
              className="replay-audio-btn"
              onClick={() => {
                setMediaError(null);
                onDismissNotice();
              }}
              aria-label="알림 닫기"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        {extractingVideo && (
          <p className="section-sub" role="status">
            영상에서 핵심 동작 6프레임을 추출하고 있어요...
          </p>
        )}

        {image && (
          <div className="image-preview-row">
            <img src={image.dataUrl} alt={image.name} className="image-preview-thumb" />
            <span>{image.name}</span>
            <button
              type="button"
              className="text-action-btn"
              onClick={() => setImage(undefined)}
              aria-label="첨부 사진 제거"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        {videoKeyframes && (
          <div className="keyframe-preview-box">
            <div className="brag-actions">
              <span className="section-sub">
                {videoKeyframes.name} · {videoKeyframes.frames.length}프레임 추출
              </span>
              <button
                type="button"
                className="text-action-btn"
                onClick={() => setVideoKeyframes(undefined)}
                aria-label="첨부 영상 제거"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <div className="keyframe-strip">
              {videoKeyframes.frames.map((frame, idx) => (
                <img
                  key={`${frame.timestampSec}-${idx}`}
                  src={frame.dataUrl}
                  alt={`${frame.timestampSec}초 프레임`}
                  className="keyframe-thumb"
                />
              ))}
            </div>
          </div>
        )}

        {isListening && (
          <p className="section-sub" role="status">
            {interimText ? `인식 중: “${interimText}”` : '듣고 있어요... 말씀이 끝나면 자동으로 보내집니다'}
          </p>
        )}

        {replyTo && (
          <div className="reply-composer-bar" role="status" aria-label="대댓 대상 자료">
            <div className="reply-composer-text">
              <CornerDownRight size={14} aria-hidden="true" />
              <span className="reply-composer-title">{replyTo.title}</span>
              <span className="reply-composer-label">자료에 대댓</span>
            </div>
            <button
              type="button"
              className="replay-audio-btn"
              onClick={onClearReplyTo}
              aria-label="대댓 취소"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}

        <form className="composer-row" onSubmit={handleSubmit}>
          <label className="media-attach-btn" aria-label="사진 또는 영상 첨부">
            <Camera size={18} aria-hidden="true" />
            <input
              type="file"
              accept="image/*,video/*"
              onChange={handleFileChange}
              hidden
            />
          </label>

          <div className="composer-input-wrap">
            <input
              ref={inputRef}
              id="messenger-message-input"
              name="message"
              type="text"
              className="composer-input"
              placeholder={
                isListening
                  ? '듣고 있어요...'
                  : replyTo
                    ? '이 자료에 대해 궁금한 점을 물어보세요'
                    : '궁금한 걸 입력하거나 말해보세요'
              }
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={busy || extractingVideo}
            />
          </div>

          {canSend ? (
            <button
              type="submit"
              className="dock-action-btn"
              disabled={busy || extractingVideo}
              aria-label="메시지 보내기"
            >
              <Send size={17} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className={`dock-action-btn ${isListening ? 'dock-action-btn-recording' : ''}`}
              disabled={busy || extractingVideo}
              onClick={onToggleMic}
              aria-label={isListening ? '음성 입력 멈추기' : '음성으로 말하기'}
            >
              {isListening ? (
                <Square size={16} aria-hidden="true" />
              ) : (
                <Mic size={18} aria-hidden="true" />
              )}
            </button>
          )}
        </form>
      </div>
    </>
  );
}
