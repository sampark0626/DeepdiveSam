import { Check, Copy, CornerDownRight, ExternalLink, Play, Sparkles } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type {
  InteractiveBlock,
  ReplyReference,
  RoutingHint,
} from '../../agent-core/index.ts';

interface InteractiveBlockViewProps {
  block: InteractiveBlock;
  disabled?: boolean;
  onQuickAction: (text: string, optionId?: string, routingHint?: RoutingHint) => void;
  onReplyToMedia?: (ref: ReplyReference) => void;
}

export function InteractiveBlockView({
  block,
  disabled,
  onQuickAction,
  onReplyToMedia,
}: InteractiveBlockViewProps) {
  const predictStorageKey =
    block.type === 'predict' ? `deepdivesam.predict.${block.prompt}` : '';
  const [selectedPredictId, setSelectedPredictId] = useState<string | null>(() => {
    if (!predictStorageKey) return null;
    try {
      return window.localStorage.getItem(predictStorageKey);
    } catch {
      return null;
    }
  });
  const [calibrationText, setCalibrationText] = useState('');
  const [calibrationSubmitted, setCalibrationSubmitted] = useState(false);
  const [copied, setCopied] = useState(false);

  if (block.type === 'co_plan') {
    return (
      <div className="block-surface">
        <h3 className="block-title">{block.question}</h3>
        <div className="choice-stack">
          {block.options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="choice-btn"
              disabled={disabled}
              onClick={() =>
                onQuickAction(
                  opt.label,
                  opt.id,
                  opt.recommendedTier
                    ? {
                        tier: opt.recommendedTier,
                        move: opt.recommendedMove,
                        source: 'frontier_lookahead',
                      }
                    : undefined,
                )
              }
            >
              <span className="choice-label">{opt.label}</span>
              <span className="choice-sub">{opt.hook}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (block.type === 'predict') {
    const isCorrect = selectedPredictId === block.correctOptionId;
    return (
      <div className="block-surface">
        <h3 className="block-title">{block.prompt}</h3>
        <div className="choice-stack">
          {block.options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`choice-btn ${selectedPredictId === opt.id ? 'choice-btn-selected' : ''}`}
              disabled={Boolean(selectedPredictId)}
              onClick={() => {
                setSelectedPredictId(opt.id);
                if (predictStorageKey) {
                  try {
                    window.localStorage.setItem(predictStorageKey, opt.id);
                  } catch {
                    // Ignore storage quota errors
                  }
                }
              }}
            >
              <span className="choice-label">{opt.label}</span>
            </button>
          ))}
        </div>

        {selectedPredictId && (
          <div className="reveal-box">
            <p className="takeaway-line">
              {isCorrect ? '정확한 직관입니다.' : '흥미로운 반전 포인트입니다.'}
            </p>
            <p style={{ margin: '6px 0 0' }}>{block.twistExplanation}</p>
          </div>
        )}
      </div>
    );
  }

  if (block.type === 'contrast') {
    return (
      <div className="block-surface">
        <h3 className="block-title">{block.title}</h3>
        <table className="contrast-table">
          <thead>
            <tr>
              <th>비교 축</th>
              {block.items.map((item) => (
                <th key={item}>{item}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row) => (
              <tr key={row.dimension}>
                <td>{row.dimension}</td>
                {row.values.map((val, idx) => (
                  <td key={`${row.dimension}-${idx}`}>{val}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="takeaway-line">{block.keyTakeaway}</p>
      </div>
    );
  }

  if (block.type === 'lexicon') {
    return (
      <div className="block-surface">
        <h3 className="block-title">새로 얻은 판단 어휘</h3>
        {block.entries.map((entry) => (
          <div key={entry.term} className="lexicon-row">
            <span className="lexicon-path">
              {entry.broadCategory} &rarr; {entry.axis}
            </span>
            <span className="lexicon-term">{entry.term}</span>
            <span className="choice-sub">{entry.meaning}</span>
          </div>
        ))}
      </div>
    );
  }

  if (block.type === 'calibration') {
    const handleCalibrate = (e: FormEvent) => {
      e.preventDefault();
      if (!calibrationText.trim()) return;
      setCalibrationSubmitted(true);
    };

    return (
      <div className="block-surface">
        <h3 className="block-title">{block.prompt}</h3>
        <form className="calibration-row" onSubmit={handleCalibrate}>
          <input
            type="text"
            className="calibration-input"
            placeholder={block.placeholder}
            value={calibrationText}
            onChange={(e) => setCalibrationText(e.target.value)}
            disabled={calibrationSubmitted}
          />
          <button
            type="submit"
            className="primary-btn"
            disabled={calibrationSubmitted || !calibrationText.trim()}
          >
            기준 대조
          </button>
        </form>

        {calibrationSubmitted && (
          <div className="reveal-box">
            <p className="takeaway-line">내 판단: {calibrationText}</p>
            <p style={{ margin: '6px 0 0' }}>{block.benchmark}</p>
          </div>
        )}
      </div>
    );
  }

  if (block.type === 'media') {
    return (
      <div className="block-surface">
        <h3 className="block-title">{block.title}</h3>
        <div className="media-cards-rail">
          {block.items.map((item) => (
            <div key={item.url} className="media-card">
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="media-card-link"
              >
                {item.thumbnailUrl ? (
                  <img
                    src={item.thumbnailUrl}
                    alt={item.title}
                    className="media-thumb"
                    loading="lazy"
                  />
                ) : item.kind === 'video' ? (
                  <div className="media-video-banner" aria-hidden="true">
                    <Play size={22} />
                  </div>
                ) : null}
                <div className="media-card-body">
                  <p className="media-card-title">{item.title}</p>
                  {item.subtitle && <p className="media-card-sub">{item.subtitle}</p>}
                </div>
              </a>
              <div className="media-card-footer">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="media-card-source"
                >
                  {item.sourceLabel ?? (item.kind === 'video' ? 'YouTube' : '링크')}
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
                {onReplyToMedia && (
                  <button
                    type="button"
                    className="media-reply-btn"
                    disabled={disabled}
                    onClick={() =>
                      onReplyToMedia({
                        kind: 'media',
                        title: item.title,
                        url: item.url,
                        sourceLabel: item.sourceLabel,
                        snippet: item.subtitle,
                      })
                    }
                    aria-label={`${item.title} 자료에 대댓으로 이어묻기`}
                  >
                    <CornerDownRight size={12} aria-hidden="true" />
                    <span>이어묻기</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // brag block
  const copyText = block.answerReveal
    ? `${block.script}\n(정답: ${block.answerReveal})`
    : block.script;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="block-surface block-surface-amber">
      <div className="brag-actions">
        <h3 className="block-title">
          <Sparkles size={16} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />
          {block.headline}
        </h3>
        <button type="button" className="text-action-btn" onClick={handleCopy}>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          <span>{copied ? '복사됨' : '복사'}</span>
        </button>
      </div>
      <p className="brag-script">{block.script}</p>
      {block.answerReveal && <p className="brag-answer">{block.answerReveal}</p>}
    </div>
  );
}
