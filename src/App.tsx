import { useMemo, useState } from 'react';
import {
  DeepDiveAgent,
  HttpAgentProvider,
  LocalPocProvider,
  ResilientAgentProvider,
  type AgePreset,
  type ImageAttachment,
  type ProviderRuntimeStatus,
  type ReignitionItem,
} from './agent-core/index.ts';
import { OpenSparkView } from './web-poc/components/OpenSparkView.tsx';
import { SessionWorkspace } from './web-poc/components/SessionWorkspace.tsx';
import { TopBar } from './web-poc/components/TopBar.tsx';
import { LocalStorageMemoryStore } from './web-poc/storage/localStorageStore.ts';

export function App() {
  const [engineStatus, setEngineStatus] = useState<ProviderRuntimeStatus>({
    mode: 'pending',
  });
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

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

  const activeSession =
    state.sessions.find((s) => s.id === state.activeSessionId) ?? null;

  const handleChangeAgePreset = (preset: AgePreset) => {
    setState(agent.setAgePreset(preset));
  };

  const handleStartSpark = async (text: string, image?: ImageAttachment) => {
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await agent.startSession(text, image);
      setState(res.state);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : '탐구를 시작하는 중 문제가 발생했습니다.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSendTurn = async (
    text: string,
    optionId?: string,
    image?: ImageAttachment,
  ) => {
    if (!activeSession) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      await agent.sendTurn(activeSession.id, text, {
        selectedOptionId: optionId,
        image,
      });
      setState(agent.getState());
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : '응답을 불러오는 중 문제가 발생했습니다.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleReignite = async (item: ReignitionItem) => {
    agent.completeReignition(item.id);
    setState(agent.setActiveSession(item.sessionId));
    setBusy(true);
    setErrorBanner(null);
    try {
      await agent.sendTurn(item.sessionId, item.prompt);
      setState(agent.getState());
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : '재점화 대화를 이어가는 중 문제가 발생했습니다.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-shell">
      <TopBar
        profile={state.profile}
        bragCount={state.bragCards.length}
        hasActiveSession={Boolean(activeSession)}
        onChangeAgePreset={handleChangeAgePreset}
        onNewSpark={() => setState(agent.setActiveSession(null))}
      />

      <main className="main-container">
        {activeSession ? (
          <SessionWorkspace
            state={state}
            session={activeSession}
            busy={busy}
            engineStatus={engineStatus}
            errorBanner={errorBanner}
            onDismissError={() => setErrorBanner(null)}
            onSendTurn={handleSendTurn}
            onReignite={handleReignite}
          />
        ) : (
          <OpenSparkView
            agePreset={state.profile.agePreset}
            sessions={state.sessions}
            busy={busy}
            engineStatus={engineStatus}
            onStartSpark={handleStartSpark}
            onOpenSession={(id) => setState(agent.setActiveSession(id))}
          />
        )}
      </main>
    </div>
  );
}

export default App;
