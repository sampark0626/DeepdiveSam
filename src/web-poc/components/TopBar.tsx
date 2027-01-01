import { Plus } from 'lucide-react';
import {
  AGE_PRESET_CONFIG,
  type AgePreset,
  type LearnerProfile,
} from '../../agent-core/index.ts';

interface TopBarProps {
  profile: LearnerProfile;
  bragCount: number;
  hasActiveSession: boolean;
  onChangeAgePreset: (preset: AgePreset) => void;
  onNewSpark: () => void;
}

const PRESET_ORDER: AgePreset[] = [
  'elementary_low',
  'elementary_high',
  'middle_high',
  'adult',
];

export function TopBar({
  profile,
  bragCount,
  hasActiveSession,
  onChangeAgePreset,
  onNewSpark,
}: TopBarProps) {
  return (
    <header className="top-bar">
      <div className="top-bar-inner">
        <div className="brand-group">
          <button
            type="button"
            className="brand-wordmark"
            onClick={onNewSpark}
            aria-label="DeepdiveSam 홈으로 이동"
          >
            <img src="/icon.svg" alt="" className="brand-mark" />
            <span>DeepdiveSam</span>
          </button>
          <span className="continuity-metric">
            연속 {profile.streakDays}일 · 도감 {bragCount}
          </span>
        </div>

        <div className="top-controls">
          <div className="segmented" role="group" aria-label="연령 눈높이 선택">
            {PRESET_ORDER.map((presetId) => {
              const meta = AGE_PRESET_CONFIG[presetId];
              return (
                <button
                  key={presetId}
                  type="button"
                  className="segmented-item"
                  aria-pressed={profile.agePreset === presetId}
                  onClick={() => onChangeAgePreset(presetId)}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>

          {hasActiveSession && (
            <button type="button" className="text-action-btn" onClick={onNewSpark}>
              <Plus size={15} aria-hidden="true" />
              <span>새 탐구</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
