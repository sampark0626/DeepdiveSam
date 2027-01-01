import {
  Bookmark,
  Headphones,
  MessageSquare,
  Plus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LearnerProfile } from '../../agent-core/index.ts';

interface TopBarProps {
  profile: LearnerProfile;
  bragCount: number;
  hasActiveSession: boolean;
  autoSpeak: boolean;
  onNewChat: () => void;
  onToggleAutoSpeak: () => void;
  onOpenThreads: () => void;
  onOpenVault: () => void;
  onOpenVoiceTalk: () => void;
}

export function TopBar({
  profile,
  bragCount,
  hasActiveSession,
  autoSpeak,
  onNewChat,
  onToggleAutoSpeak,
  onOpenThreads,
  onOpenVault,
  onOpenVoiceTalk,
}: TopBarProps) {
  return (
    <header className="chat-header">
      <div className="chat-header-main">
        <button
          type="button"
          className="mentor-identity-btn"
          onClick={onNewChat}
          aria-label="새 탐구 대화 시작"
          title="새 대화 시작"
        >
          <div className="mentor-avatar" aria-hidden="true">
            S
          </div>
          <div className="mentor-title-group">
            <h1 className="mentor-name">
              샘<span className="header-label-hide-xs"> · DeepdiveSam</span>
            </h1>
            <p className="mentor-status">
              연속 {profile.streakDays}일 · 도감 {bragCount}
            </p>
          </div>
        </button>

        <div className="header-actions">
          {hasActiveSession && (
            <button
              type="button"
              className="icon-btn"
              onClick={onNewChat}
              aria-label="새 탐구 대화 시작"
              title="새 대화"
            >
              <Plus size={16} aria-hidden="true" />
              <span className="header-label-hide-xs">새 대화</span>
            </button>
          )}

          <button
            type="button"
            className={`icon-btn ${autoSpeak ? 'icon-btn-active' : ''}`}
            aria-pressed={autoSpeak}
            onClick={onToggleAutoSpeak}
            aria-label={autoSpeak ? '자동 음성 답변 끄기' : '자동 음성 답변 켜기'}
            title={autoSpeak ? '자동 음성 답변 켜짐' : '자동 음성 답변 꺼짐'}
          >
            {autoSpeak ? (
              <Volume2 size={15} aria-hidden="true" />
            ) : (
              <VolumeX size={15} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={onOpenThreads}
            aria-label="대화 목록 열기"
          >
            <MessageSquare size={15} aria-hidden="true" />
            <span className="header-label-hide-xs">대화</span>
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={onOpenVault}
            aria-label="맵과 도감 열기"
          >
            <Bookmark size={15} aria-hidden="true" />
            <span className="header-label-hide-xs">도감</span>
          </button>

          <button
            type="button"
            className="voice-call-btn"
            onClick={onOpenVoiceTalk}
            aria-label="보이스톡 음성 대화 시작"
          >
            <Headphones size={15} aria-hidden="true" />
            <span>보이스톡</span>
          </button>
        </div>
      </div>
    </header>
  );
}
