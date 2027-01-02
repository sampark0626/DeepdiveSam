import { Check, Copy, Plus, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DeepDiveAgent,
  HttpAgentProvider,
  LocalPocProvider,
  ResilientAgentProvider,
  type AudienceLevel,
  type AudioClipAttachment,
  type DeepDiveSession,
  type ImageAttachment,
  type ProviderRuntimeStatus,
  type ReignitionItem,
  type ReplyReference,
  type RoutingHint,
  type VideoKeyframesAttachment,
} from './agent-core/index.ts';
import { KnowledgeMapView } from './web-poc/components/KnowledgeMapView.tsx';
import { MessengerRoom } from './web-poc/components/MessengerRoom.tsx';
import { TopBar } from './web-poc/components/TopBar.tsx';
import { VaultView } from './web-poc/components/VaultView.tsx';
import {
  VoiceTalkOverlay,
  type VoiceOrbState,
} from './web-poc/components/VoiceTalkOverlay.tsx';
import { LocalStorageMemoryStore } from './web-poc/storage/localStorageStore.ts';
import {
  isAudioRecordingSupported,
  isWebSpeechRecognitionSupported,
  speakKorean,
  startAudioClipRecorder,
  startWebSpeechRecognition,
  stopSpeaking,
} from './web-poc/utils/voiceEngine.ts';

type SheetKind = null | 'threads' | 'vault';
type VaultSubTab = 'map' | 'vault';

export function App() {
  const [engineStatus, setEngineStatus] = useState<ProviderRuntimeStatus>({
    mode: 'pending',
  });
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [openSheet, setOpenSheet] = useState<SheetKind>(null);
  const [vaultSubTab, setVaultSubTab] = useState<VaultSubTab>('vault');
  const [autoSpeak, setAutoSpeak] = useState(false);

  // Voice talk & inline mic state
  const [voiceOverlayOpen, setVoiceOverlayOpen] = useState(false);
  const [handsFree, setHandsFree] = useState(true);
  const [voiceState, setVoiceState] = useState<VoiceOrbState>('idle');
  const [interimText, setInterimText] = useState('');

  const speechStopRef = useRef<(() => void) | null>(null);
  const recorderRef = useRef<{
    stop: () => Promise<AudioClipAttachment>;
    cancel: () => void;
  } | null>(null);
  const voiceOverlayOpenRef = useRef(false);
  const handsFreeRef = useRef(true);

  useEffect(() => {
    voiceOverlayOpenRef.current = voiceOverlayOpen;
  }, [voiceOverlayOpen]);

  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);

  const agent = useMemo(() => {
    const provider = new ResilientAgentProvider(
      new HttpAgentProvider('/api/agent-turn'),
      new LocalPocProvider(),
      (nextStatus) => setEngineStatus(nextStatus),
    );
    return new DeepDiveAgent(provider, new LocalStorageMemoryStore());
  }, []);

  const [state, setState] = useState(() => agent.getState());
  const [busy, setBusy] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [pendingReplyTo, setPendingReplyTo] = useState<ReplyReference | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyReference | null>(null);
  const [copiedThreadId, setCopiedThreadId] = useState<string | null>(null);

  const activeSession =
    state.sessions.find((s) => s.id === state.activeSessionId) ?? null;
  const lastAgentMsg = activeSession
    ? [...activeSession.messages].reverse().find((m) => m.role === 'agent')
    : undefined;
  const latestHooks = lastAgentMsg?.branchHooks ?? [];

  const stopActiveListening = useCallback(() => {
    speechStopRef.current?.();
    speechStopRef.current = null;
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    setInterimText('');
    setVoiceState((prev) => (prev === 'listening' ? 'idle' : prev));
  }, []);

  const startListeningRef = useRef<() => void>(() => {});

  const speakAndMaybeRelisten = useCallback(
    (text: string, audience: AudienceLevel, fromVoiceMode: boolean) => {
      setVoiceState('speaking');
      speakKorean(text, {
        audience,
        onStart: () => setVoiceState('speaking'),
        onEnd: () => {
          setVoiceState('idle');
          if (fromVoiceMode && voiceOverlayOpenRef.current && handsFreeRef.current) {
            setTimeout(() => {
              if (voiceOverlayOpenRef.current) {
                startListeningRef.current();
              }
            }, 350);
          }
        },
      });
    },
    [],
  );

  const handleSendMessage = useCallback(
    async (
      text: string,
      options?: {
        optionId?: string;
        routingHint?: RoutingHint;
        replyTo?: ReplyReference;
        image?: ImageAttachment;
        videoKeyframes?: VideoKeyframesAttachment;
        audioClip?: AudioClipAttachment;
        fromVoiceMode?: boolean;
      },
    ) => {
      const effectiveReplyTo = options?.replyTo ?? replyTo ?? undefined;
      setReplyTo(null);
      setPendingReplyTo(effectiveReplyTo ?? null);
      setBusy(true);
      setNoticeText(null);
      setStreamingText('');
      setPendingUserText(text.trim() || (options?.audioClip ? '음성 메시지' : null));
      if (options?.fromVoiceMode) setVoiceState('thinking');

      try {
        const currentState = agent.getState();
        const currentSession =
          currentState.sessions.find((s) => s.id === currentState.activeSessionId) ?? null;
        const voiceMode = Boolean(options?.fromVoiceMode || voiceOverlayOpenRef.current);

        let replyText = '';
        if (!currentSession) {
          const res = await agent.startSession(text, {
            image: options?.image,
            videoKeyframes: options?.videoKeyframes,
            audioClip: options?.audioClip,
            replyTo: effectiveReplyTo,
            voiceMode,
            onTextDelta: (acc) => setStreamingText(acc),
          });
          setState(res.state);
          replyText = res.turnOutput.replyText;
        } else {
          const res = await agent.sendTurn(currentSession.id, text, {
            selectedOptionId: options?.optionId,
            routingHint: options?.routingHint,
            replyTo: effectiveReplyTo,
            image: options?.image,
            videoKeyframes: options?.videoKeyframes,
            audioClip: options?.audioClip,
            voiceMode,
            onTextDelta: (acc) => setStreamingText(acc),
          });
          setState(agent.getState());
          replyText = res.replyText;
        }

        const latestState = agent.getState();
        const latestSession = latestState.sessions.find(
          (s) => s.id === latestState.activeSessionId,
        );
        const latestAudience =
          latestSession?.inferredAudience ?? latestState.profile.defaultAudience ?? 'adult';
        if (replyText && (autoSpeak || voiceMode)) {
          speakAndMaybeRelisten(replyText, latestAudience, Boolean(options?.fromVoiceMode));
        } else if (options?.fromVoiceMode) {
          setVoiceState('idle');
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : '응답을 불러오는 중 문제가 발생했습니다.';
        setNoticeText(msg);
        if (options?.fromVoiceMode) setVoiceState('idle');
      } finally {
        setStreamingText('');
        setPendingUserText(null);
        setPendingReplyTo(null);
        setBusy(false);
      }
    },
    [agent, autoSpeak, replyTo, speakAndMaybeRelisten],
  );

  const startListening = useCallback(async () => {
    stopSpeaking();
    setNoticeText(null);
    setInterimText('');

    if (isWebSpeechRecognitionSupported()) {
      setVoiceState('listening');
      let gotFinal = false;
      const handle = startWebSpeechRecognition({
        onInterim: (t) => setInterimText(t),
        onFinal: (finalText) => {
          gotFinal = true;
          speechStopRef.current = null;
          setInterimText('');
          handleSendMessage(finalText, {
            fromVoiceMode: voiceOverlayOpenRef.current,
          });
        },
        onError: (msg) => {
          setNoticeText(msg);
          setVoiceState('idle');
        },
        onEnd: () => {
          speechStopRef.current = null;
          if (!gotFinal) {
            setVoiceState((prev) => (prev === 'listening' ? 'idle' : prev));
          }
        },
      });
      speechStopRef.current = handle.stop;
      return;
    }

    if (isAudioRecordingSupported()) {
      try {
        setVoiceState('listening');
        recorderRef.current = await startAudioClipRecorder();
        setInterimText('말씀이 끝나면 버튼을 한 번 더 눌러 전송하세요');
      } catch {
        setNoticeText('마이크 권한을 허용해 주시면 음성으로 대화할 수 있습니다.');
        setVoiceState('idle');
      }
      return;
    }

    setNoticeText('이 브라우저에서는 음성 인식을 지원하지 않습니다.');
    setVoiceState('idle');
  }, [handleSendMessage]);

  useEffect(() => {
    startListeningRef.current = () => {
      void startListening();
    };
  }, [startListening]);

  const handleToggleMic = useCallback(async () => {
    if (voiceState === 'listening') {
      if (recorderRef.current) {
        const rec = recorderRef.current;
        recorderRef.current = null;
        setInterimText('');
        try {
          const clip = await rec.stop();
          await handleSendMessage('', {
            audioClip: clip,
            fromVoiceMode: voiceOverlayOpenRef.current,
          });
        } catch {
          setNoticeText('음성을 녹음하지 못했습니다. 다시 시도해 주세요.');
          setVoiceState('idle');
        }
        return;
      }
      stopActiveListening();
      return;
    }

    if (voiceState === 'speaking') {
      stopSpeaking();
      void startListening();
      return;
    }

    void startListening();
  }, [handleSendMessage, startListening, stopActiveListening, voiceState]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      stopActiveListening();
    };
  }, [stopActiveListening]);

  const handleNewChat = useCallback(() => {
    stopSpeaking();
    stopActiveListening();
    setNoticeText(null);
    setReplyTo(null);
    setState(agent.setActiveSession(null));
    setOpenSheet(null);
  }, [agent, stopActiveListening]);

  const handleCopyTranscript = useCallback(async (session: DeepDiveSession) => {
    const lines = [
      `[${session.title}]`,
      ...session.messages.map((m) => {
        const speaker = m.role === 'user' ? '나' : '샘';
        const quote = m.replyTo ? ` (↩ ${m.replyTo.title})` : '';
        return `${speaker}${quote}: ${m.text}`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
    } catch {
      // Ignore clipboard failures in restricted browsers
    }
    setCopiedThreadId(session.id);
    setTimeout(() => setCopiedThreadId((prev) => (prev === session.id ? null : prev)), 1600);
  }, []);

  const handleClearAllSessions = useCallback(() => {
    stopSpeaking();
    stopActiveListening();
    setNoticeText(null);
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith('deepdivesam.predict.')) keysToRemove.push(key);
      }
      for (const key of keysToRemove) window.localStorage.removeItem(key);
    } catch {
      // Ignore storage access errors
    }
    setState(agent.clearSessions());
    setOpenSheet(null);
  }, [agent, stopActiveListening]);

  const handleReignite = async (item: ReignitionItem) => {
    agent.completeReignition(item.id);
    setState(agent.setActiveSession(item.sessionId));
    setOpenSheet(null);
    await handleSendMessage(item.prompt);
  };

  const sessionNodes = activeSession
    ? state.nodes.filter((n) => n.sessionId === activeSession.id)
    : state.nodes;

  const engineLine =
    engineStatus.mode === 'live'
      ? `실시간 AI 연결됨 (${engineStatus.model ?? 'Gemini'})`
      : engineStatus.mode === 'local-fallback'
        ? '로컬 시뮬레이터 동작 중 (배포 후 실시간 AI 자동 연결)'
        : '동적 AI 라우팅 대기 중';

  return (
    <div className="app-shell">
      <div className="messenger-frame">
        <TopBar
          profile={state.profile}
          bragCount={state.bragCards.length}
          hasActiveSession={Boolean(activeSession)}
          autoSpeak={autoSpeak}
          onNewChat={handleNewChat}
          onToggleAutoSpeak={() => {
            setAutoSpeak((prev) => {
              if (prev) stopSpeaking();
              return !prev;
            });
          }}
          onOpenThreads={() => setOpenSheet('threads')}
          onOpenVault={() => setOpenSheet('vault')}
          onOpenVoiceTalk={() => {
            setVoiceOverlayOpen(true);
            void startListening();
          }}
        />

        <MessengerRoom
          session={activeSession}
          busy={busy}
          streamingText={streamingText}
          pendingUserText={pendingUserText}
          pendingReplyTo={pendingReplyTo}
          replyTo={replyTo}
          isListening={voiceState === 'listening' && !voiceOverlayOpen}
          interimText={interimText}
          noticeText={noticeText}
          onDismissNotice={() => setNoticeText(null)}
          onSetReplyTo={(ref) => setReplyTo(ref)}
          onClearReplyTo={() => setReplyTo(null)}
          onSendMessage={handleSendMessage}
          onToggleMic={() => void handleToggleMic()}
          onSpeakMessage={(text) =>
            speakKorean(text, {
              audience:
                activeSession?.inferredAudience ??
                state.profile.defaultAudience ??
                'adult',
            })
          }
        />

        {/* Slide-over Sheets: Threads or Map & Vault */}
        {openSheet && (
          <div
            className="sheet-backdrop"
            role="presentation"
            onClick={() => setOpenSheet(null)}
          >
            <aside
              className="sheet-panel"
              role="dialog"
              aria-modal="true"
              aria-label={openSheet === 'threads' ? '대화 목록' : '지식 맵과 도감'}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sheet-header">
                <h2 className="sheet-title">
                  {openSheet === 'threads' ? '대화 목록' : '맵 · 도감'}
                </h2>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setOpenSheet(null)}
                  aria-label="닫기"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="sheet-body">
                {openSheet === 'threads' ? (
                  <>
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={handleNewChat}
                    >
                      <Plus size={15} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />
                      새 탐구 대화 시작
                    </button>

                    <div className="thread-list">
                      {state.sessions.length === 0 ? (
                        <p className="section-sub" style={{ paddingTop: 12 }}>
                          아직 대화 기록이 없습니다. 샘에게 궁금한 것을 먼저 보내보세요.
                        </p>
                      ) : (
                        state.sessions.map((s) => (
                          <div key={s.id} className="thread-row">
                            <button
                              type="button"
                              className={`thread-item ${
                                activeSession?.id === s.id ? 'thread-item-active' : ''
                              }`}
                              onClick={() => {
                                setReplyTo(null);
                                setState(agent.setActiveSession(s.id));
                                setOpenSheet(null);
                              }}
                            >
                              <span>{s.title}</span>
                            </button>
                            <button
                              type="button"
                              className="replay-audio-btn"
                              onClick={() => void handleCopyTranscript(s)}
                              aria-label={`${s.title} 대화 복사`}
                              title="대화 복사"
                            >
                              {copiedThreadId === s.id ? (
                                <Check size={15} aria-hidden="true" />
                              ) : (
                                <Copy size={15} aria-hidden="true" />
                              )}
                            </button>
                            <button
                              type="button"
                              className="replay-audio-btn"
                              onClick={() => {
                                if (activeSession?.id === s.id) setReplyTo(null);
                                setState(agent.deleteSession(s.id));
                              }}
                              aria-label={`${s.title} 대화 삭제`}
                              title="대화 삭제"
                            >
                              <Trash2 size={15} aria-hidden="true" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="segmented" role="tablist" aria-label="도감 보기 전환">
                      <button
                        type="button"
                        role="tab"
                        className="segmented-item"
                        aria-selected={vaultSubTab === 'vault'}
                        onClick={() => setVaultSubTab('vault')}
                      >
                        어휘 · 뽐내기 ({state.bragCards.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        className="segmented-item"
                        aria-selected={vaultSubTab === 'map'}
                        onClick={() => setVaultSubTab('map')}
                      >
                        지식 맵 ({sessionNodes.length})
                      </button>
                    </div>

                    {vaultSubTab === 'vault' ? (
                      <VaultView
                        lexicon={state.lexicon}
                        bragCards={state.bragCards}
                        reignitionQueue={state.reignitionQueue}
                        onReignite={(item) => void handleReignite(item)}
                      />
                    ) : (
                      <KnowledgeMapView
                        nodes={sessionNodes}
                        onBranchFromNode={(prompt) => {
                          setOpenSheet(null);
                          void handleSendMessage(prompt);
                        }}
                      />
                    )}
                  </>
                )}
              </div>

              <div className="sheet-footer">
                {openSheet === 'threads' && state.sessions.length > 0 ? (
                  <button
                    type="button"
                    className="text-action-btn"
                    onClick={handleClearAllSessions}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    <span>대화 기록 모두 비우기</span>
                  </button>
                ) : (
                  <>
                    {engineLine}
                    {engineStatus.routing && (
                      <span>
                        {' '}
                        · 최근 라우팅: {engineStatus.routing.tier.toUpperCase()} (
                        {engineStatus.routing.model})
                      </span>
                    )}
                  </>
                )}
              </div>
            </aside>
          </div>
        )}

        {/* Full Hands-Free Voice Talk Overlay */}
        {voiceOverlayOpen && (
          <VoiceTalkOverlay
            voiceState={voiceState}
            handsFree={handsFree}
            interimText={interimText}
            lastAgentText={lastAgentMsg?.text ?? ''}
            voiceError={noticeText}
            quickHooks={latestHooks}
            onToggleHandsFree={() => setHandsFree((prev) => !prev)}
            onOrbTap={() => void handleToggleMic()}
            onQuickHook={(text, optionId, routingHint) => {
              stopSpeaking();
              stopActiveListening();
              void handleSendMessage(text, {
                optionId,
                routingHint,
                fromVoiceMode: true,
              });
            }}
            onClose={() => {
              stopSpeaking();
              stopActiveListening();
              setVoiceOverlayOpen(false);
            }}
          />
        )}
      </div>
    </div>
  );
}

export default App;
