import { ArrowUpRight, Camera, Send, X } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import type {
  AgentWorkspaceState,
  DeepDiveSession,
  ImageAttachment,
  ProviderRuntimeStatus,
  ReignitionItem,
} from '../../agent-core/index.ts';
import { resizeImageFile } from '../utils/imageResize.ts';
import { InteractiveBlockView } from './InteractiveBlockView.tsx';
import { KnowledgeMapView } from './KnowledgeMapView.tsx';
import { VaultView } from './VaultView.tsx';

type WorkspaceTab = 'chat' | 'map' | 'vault';

interface SessionWorkspaceProps {
  state: AgentWorkspaceState;
  session: DeepDiveSession;
  busy: boolean;
  engineStatus: ProviderRuntimeStatus;
  errorBanner: string | null;
  onDismissError: () => void;
  onSendTurn: (text: string, optionId?: string, image?: ImageAttachment) => void;
  onReignite: (item: ReignitionItem) => void;
}

export function SessionWorkspace({
  state,
  session,
  busy,
  engineStatus,
  errorBanner,
  onDismissError,
  onSendTurn,
  onReignite,
}: SessionWorkspaceProps) {
  const [tab, setTab] = useState<WorkspaceTab>('chat');
  const [draft, setDraft] = useState('');
  const [image, setImage] = useState<ImageAttachment | undefined>(undefined);

  const sessionNodes = state.nodes.filter((n) => n.sessionId === session.id);
  const lastAgentMsg = [...session.messages].reverse().find((m) => m.role === 'agent');
  const latestHooks = lastAgentMsg?.branchHooks ?? [];

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const resized = await resizeImageFile(file);
    setImage(resized);
    e.target.value = '';
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if ((!draft.trim() && !image) || busy) return;
    onSendTurn(draft.trim() || `${image?.name ?? '사진'}에 대해 더 알려줘`, undefined, image);
    setDraft('');
    setImage(undefined);
  };

  return (
    <section aria-label="탐구 워크스페이스">
      <div className="workspace-header">
        <div>
          <h1 className="workspace-title">{session.title}</h1>
          {engineStatus.mode === 'live' && (
            <p className="section-sub">실시간 AI 멘토 ({engineStatus.model ?? 'Gemini'})</p>
          )}
        </div>
        <div className="segmented" role="tablist" aria-label="보기 전환">
          <button
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={tab === 'chat'}
            onClick={() => setTab('chat')}
          >
            탐구 대화
          </button>
          <button
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={tab === 'map'}
            onClick={() => setTab('map')}
          >
            지식 맵 ({sessionNodes.length})
          </button>
          <button
            type="button"
            role="tab"
            className="segmented-item"
            aria-selected={tab === 'vault'}
            onClick={() => setTab('vault')}
          >
            어휘·뽐내기 ({state.bragCards.length})
          </button>
        </div>
      </div>

      {errorBanner && (
        <div className="block-surface block-surface-amber" style={{ marginBottom: 14 }}>
          <div className="brag-actions">
            <span>{errorBanner}</span>
            <button type="button" className="text-action-btn" onClick={onDismissError}>
              닫기
            </button>
          </div>
        </div>
      )}

      {session.plan && tab === 'chat' && (
        <div className="plan-strip" aria-label="함께 세운 탐구 계획">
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

      {tab === 'chat' && (
        <>
          <div className="chat-stream">
            {session.messages.map((msg) =>
              msg.role === 'user' ? (
                <div key={msg.id} className="msg-user">
                  {msg.image && (
                    <img
                      src={msg.image.dataUrl}
                      alt={msg.image.name}
                      style={{
                        maxWidth: '100%',
                        maxHeight: 160,
                        borderRadius: 8,
                        display: 'block',
                        marginBottom: 8,
                      }}
                    />
                  )}
                  <span>{msg.text}</span>
                </div>
              ) : (
                <div key={msg.id} className="msg-agent">
                  <p className="msg-agent-text">{msg.text}</p>
                  {msg.blocks?.map((block, idx) => (
                    <InteractiveBlockView
                      key={`${msg.id}-b-${idx}`}
                      block={block}
                      disabled={busy}
                      onQuickAction={(text, optId) => onSendTurn(text, optId)}
                    />
                  ))}
                </div>
              ),
            )}

            {busy && (
              <p className="engine-status-line" role="status">
                멘토가 탐구 가지를 정리하고 있습니다...
              </p>
            )}
          </div>

          <div className="momentum-bar">
            {latestHooks.length > 0 && (
              <div className="branch-hooks-row" aria-label="원탭 다음 호기심 가지">
                {latestHooks.map((hook) => (
                  <button
                    key={hook.id}
                    type="button"
                    className="branch-hook-btn"
                    disabled={busy}
                    onClick={() => onSendTurn(hook.label, hook.id)}
                  >
                    <span>{hook.label}</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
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

            <form className="inline-composer" onSubmit={handleSubmit}>
              <label className="icon-upload-label" aria-label="사진 첨부">
                <Camera size={17} aria-hidden="true" />
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  hidden
                />
              </label>
              <input
                type="text"
                className="inline-input"
                placeholder="직접 궁금한 점을 이어서 물어보세요"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={busy}
              />
              <button
                type="submit"
                className="primary-btn"
                disabled={busy || (!draft.trim() && !image)}
                aria-label="전송"
              >
                <Send size={15} aria-hidden="true" />
              </button>
            </form>
          </div>
        </>
      )}

      {tab === 'map' && (
        <KnowledgeMapView
          nodes={sessionNodes}
          onBranchFromNode={(prompt) => {
            setTab('chat');
            onSendTurn(prompt);
          }}
        />
      )}

      {tab === 'vault' && (
        <VaultView
          lexicon={state.lexicon}
          bragCards={state.bragCards}
          reignitionQueue={state.reignitionQueue}
          onReignite={(item) => {
            setTab('chat');
            onReignite(item);
          }}
        />
      )}
    </section>
  );
}
