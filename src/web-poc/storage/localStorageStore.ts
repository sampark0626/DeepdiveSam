import type { AgentWorkspaceState, MemoryStore } from '../../agent-core/index.ts';

const STORAGE_KEY = 'deepdivesam.workspace.v1';

export class LocalStorageMemoryStore implements MemoryStore {
  load(): AgentWorkspaceState | null {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as AgentWorkspaceState;
    } catch {
      return null;
    }
  }

  save(state: AgentWorkspaceState): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors in POC mode
    }
  }
}
