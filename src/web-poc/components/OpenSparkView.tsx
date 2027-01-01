import { ArrowRight, Camera, Send, X } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AGE_PRESET_CONFIG,
  type AgePreset,
  type DeepDiveSession,
  type ImageAttachment,
  type ProviderRuntimeStatus,
} from '../../agent-core/index.ts';
import { resizeImageFile } from '../utils/imageResize.ts';

interface OpenSparkViewProps {
  agePreset: AgePreset;
  sessions: DeepDiveSession[];
  busy: boolean;
  engineStatus: ProviderRuntimeStatus;
  onStartSpark: (text: string, image?: ImageAttachment) => void;
  onOpenSession: (sessionId: string) => void;
}

export function OpenSparkView({
  agePreset,
  sessions,
  busy,
  engineStatus,
  onStartSpark,
  onOpenSession,
}: OpenSparkViewProps) {
  const [text, setText] = useState('');
  const [image, setImage] = useState<ImageAttachment | undefined>(undefined);
  const preset = AGE_PRESET_CONFIG[agePreset];

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const resized = await resizeImageFile(file);
    setImage(resized);
    e.target.value = '';
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() && !image) return;
    onStartSpark(text.trim(), image);
    setText('');
    setImage(undefined);
  };

  const statusCopy =
    engineStatus.mode === 'live'
      ? `실시간 AI 멘토 연결됨 (Netlify AI Gateway · ${engineStatus.model ?? 'Gemini'})`
      : engineStatus.mode === 'local-fallback'
        ? 'Netlify AI Gateway 미연결 환경으로 로컬 시뮬레이터로 동작 중'
        : '실시간 AI 멘토 준비 중 (Netlify AI Gateway 우선 연결)';

  return (
    <section className="spark-stage" aria-label="열린 호기심 시작">
      <div>
        <h1 className="spark-heading">지금 문득 궁금한 것을 던져 보세요</h1>
        <p className="spark-subcopy">
          주제 제한 없이 한 줄 질문이나 사진 한 장으로 시작합니다. 길게 쓰지 않아도 탭 한 번으로 깊게 파고들고, 바로 뽐낼 수 있는 나만의 안목으로 남깁니다.
        </p>
      </div>

      <form className="spark-composer" onSubmit={handleSubmit}>
        <textarea
          className="spark-textarea"
          placeholder="예: 방금 본 것, 문득 떠오른 '왜 그렇지?', 더 잘 알고 싶은 분야 무엇이든"
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={busy}
          rows={2}
        />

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

        <div className="spark-composer-footer">
          <label className="icon-upload-label">
            <Camera size={16} aria-hidden="true" />
            <span>사진 첨부</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              hidden
            />
          </label>

          <button
            type="submit"
            className="primary-btn"
            disabled={busy || (!text.trim() && !image)}
          >
            <span>{busy ? '준비 중...' : '탐구 시작'}</span>
            <Send size={15} aria-hidden="true" />
          </button>
        </div>
      </form>

      <div className="spark-hints">
        <h2 className="section-title">가볍게 눌러서 시작하기</h2>
        <p className="section-sub">
          현재 눈높이({preset.label}): {preset.shortDesc}
        </p>
        <div className="hint-list">
          {preset.openSparkHints.map((hint) => (
            <button
              key={hint}
              type="button"
              className="hint-row"
              disabled={busy}
              onClick={() => onStartSpark(hint)}
            >
              <span>{hint}</span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>

      {sessions.length > 0 && (
        <div className="spark-hints">
          <h2 className="section-title">이어서 파고들기</h2>
          <div className="hint-list">
            {sessions.slice(0, 5).map((s) => (
              <button
                key={s.id}
                type="button"
                className="hint-row"
                onClick={() => onOpenSession(s.id)}
              >
                <span>{s.title}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="engine-status-line">{statusCopy}</p>
    </section>
  );
}
