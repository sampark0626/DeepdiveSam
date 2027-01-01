import { Check, Copy, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type {
  BragCard,
  LexiconEntry,
  ReignitionItem,
} from '../../agent-core/index.ts';

interface VaultViewProps {
  lexicon: LexiconEntry[];
  bragCards: BragCard[];
  reignitionQueue: ReignitionItem[];
  onReignite: (item: ReignitionItem) => void;
}

export function VaultView({
  lexicon,
  bragCards,
  reignitionQueue,
  onReignite,
}: VaultViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (card: BragCard) => {
    const content = card.answerReveal
      ? `${card.script}\n(정답: ${card.answerReveal})`
      : card.script;
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      // Fallback visual confirmation
    }
    setCopiedId(card.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="vault-grid">
      <section>
        <h2 className="section-title">뽐내기·가족 퀴즈 도감</h2>
        <p className="section-sub">
          누군가에게 한 번 꺼내어 말할 때 지식이 진짜 취향으로 굳어집니다.
        </p>
        <div className="map-list" style={{ marginTop: 12 }}>
          {bragCards.length === 0 ? (
            <div className="empty-state">
              탐구를 몇 번 탭하면 바로 써먹을 수 있는 뽐내기·퀴즈 카드가 쌓입니다.
            </div>
          ) : (
            bragCards.map((card) => (
              <div key={card.id} className="block-surface block-surface-amber">
                <div className="brag-actions">
                  <span className="choice-sub">
                    {card.topicTitle} · {card.mode === 'reverse_quiz' ? '가족 퀴즈' : '한 마디 뽐내기'}
                  </span>
                  <button
                    type="button"
                    className="text-action-btn"
                    onClick={() => handleCopy(card)}
                  >
                    {copiedId === card.id ? (
                      <Check size={14} aria-hidden="true" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                    <span>{copiedId === card.id ? '복사됨' : '복사'}</span>
                  </button>
                </div>
                <p className="brag-script">{card.script}</p>
                {card.answerReveal && <p className="brag-answer">{card.answerReveal}</p>}
              </div>
            ))
          )}
        </div>
      </section>

      <section>
        <h2 className="section-title">나만의 판단 어휘집</h2>
        <p className="section-sub">
          막연한 느낌을 정밀한 언어로 바꾸면 세상을 보는 해상도가 올라갑니다.
        </p>
        <div className="block-surface" style={{ marginTop: 12 }}>
          {lexicon.length === 0 ? (
            <p className="choice-sub" style={{ margin: 0 }}>
              아직 수집된 판단 어휘가 없습니다.
            </p>
          ) : (
            lexicon.map((entry) => (
              <div key={entry.id} className="lexicon-row">
                <span className="lexicon-path">
                  {entry.topicTitle} · {entry.broadCategory} &rarr; {entry.axis}
                </span>
                <span className="lexicon-term">{entry.term}</span>
                <span className="choice-sub">{entry.meaning}</span>
              </div>
            ))
          )}
        </div>
      </section>

      <section>
        <h2 className="section-title">다시 꺼내볼 호기심</h2>
        <p className="section-sub">
          잊어버릴 때쯤 다시 꺼내는 시차 회상이 장기 기억을 만듭니다.
        </p>
        <div className="map-list" style={{ marginTop: 12 }}>
          {reignitionQueue.length === 0 ? (
            <p className="choice-sub" style={{ margin: 0 }}>
              예약된 재점화 질문이 아직 없습니다.
            </p>
          ) : (
            reignitionQueue.map((item) => (
              <div key={item.id} className="map-node-item">
                <div>
                  <p className="map-node-title">{item.prompt}</p>
                  <p className="map-node-summary">
                    {item.topicTitle} · 예정일 {item.dueAtIso.slice(0, 10)}
                  </p>
                </div>
                <button
                  type="button"
                  className="text-action-btn"
                  onClick={() => onReignite(item)}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>이어가기</span>
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
