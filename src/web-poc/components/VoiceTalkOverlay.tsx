import { Mic, PhoneOff, Square, Volume2 } from 'lucide-react';
import type { BranchHook, RoutingHint } from '../../agent-core/index.ts';

export type VoiceOrbState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface VoiceTalkOverlayProps {
  voiceState: VoiceOrbState;
  handsFree: boolean;
  interimText: string;
  lastAgentText: string;
  voiceError: string | null;
  quickHooks: BranchHook[];
  onToggleHandsFree: () => void;
  onOrbTap: () => void;
  onQuickHook: (text: string, optionId: string, routingHint?: RoutingHint) => void;
  onClose: () => void;
}

const STATE_LABELS: Record<VoiceOrbState, string> = {
  idle: '동그라미를 탭해서 말하기',
  listening: '듣고 있어요... 말씀해 주세요',
  thinking: '샘이 생각하고 있어요...',
  speaking: '샘이 말하고 있어요 (탭해서 끊기)',
};

export function VoiceTalkOverlay({
  voiceState,
  handsFree,
  interimText,
  lastAgentText,
  voiceError,
  quickHooks,
  onToggleHandsFree,
  onOrbTap,
  onQuickHook,
  onClose,
}: VoiceTalkOverlayProps) {
  const orbClass =
    voiceState === 'listening'
      ? 'voice-orb-btn voice-orb-listening'
      : voiceState === 'speaking'
        ? 'voice-orb-btn voice-orb-speaking'
        : 'voice-orb-btn';

  return (
    <div className="voice-overlay" role="dialog" aria-modal="true" aria-label="샘과 보이스톡">
      <div className="voice-top">
        <h2 className="voice-title">샘과 보이스톡</h2>
        <button
          type="button"
          className="voice-handsfree-btn"
          aria-pressed={handsFree}
          onClick={onToggleHandsFree}
        >
          연속 대화 {handsFree ? '켜짐' : '꺼짐'}
        </button>
      </div>

      <div className="voice-center">
        <button
          type="button"
          className={orbClass}
          onClick={onOrbTap}
          aria-label={STATE_LABELS[voiceState]}
        >
          {voiceState === 'listening' ? (
            <Square size={40} aria-hidden="true" />
          ) : voiceState === 'speaking' ? (
            <Volume2 size={46} aria-hidden="true" />
          ) : (
            <Mic size={46} aria-hidden="true" />
          )}
        </button>

        <p className="voice-state-label">{STATE_LABELS[voiceState]}</p>

        {voiceError && <p className="voice-caption">{voiceError}</p>}
        {interimText && <p className="voice-caption">“{interimText}”</p>}
        {!interimText && lastAgentText && (
          <p className="voice-caption">{lastAgentText}</p>
        )}

        {quickHooks.length > 0 && voiceState !== 'listening' && (
          <div className="voice-chips">
            {quickHooks.slice(0, 2).map((hook) => (
              <button
                key={hook.id}
                type="button"
                className="voice-chip-btn"
                onClick={() =>
                  onQuickHook(
                    hook.label,
                    hook.id,
                    hook.recommendedTier
                      ? {
                          tier: hook.recommendedTier,
                          move: hook.recommendedMove,
                          source: 'frontier_lookahead',
                        }
                      : undefined,
                  )
                }
              >
                {hook.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="voice-bottom">
        <button type="button" className="voice-end-btn" onClick={onClose}>
          <PhoneOff size={18} aria-hidden="true" />
          <span>톡방으로 돌아가기</span>
        </button>
      </div>
    </div>
  );
}
