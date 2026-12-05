import type { TabMode } from '@minimalcorp/tsunagi-shared';
import { claudeAdapter } from './claude.js';
import { codexAdapter } from './codex.js';
import { opencodeAdapter } from './opencode.js';
import type { AgentAdapter, AgentId, ProfileAgentAdapter } from './types.js';

export * from './types.js';
export { getAgentAvailability } from './cli.js';
export { opencodeAdapter };

const ADAPTERS: Record<AgentId, AgentAdapter> = {
  claude: claudeAdapter,
  codex: codexAdapter,
  opencode: opencodeAdapter,
};

export const AGENTS: readonly AgentAdapter[] = Object.values(ADAPTERS);

function hasProfile(agent: AgentAdapter): agent is ProfileAgentAdapter {
  return agent.profile !== undefined;
}

/** ログインとプロファイルを持つエージェント（Claude / Codex） */
export const PROFILE_AGENTS: readonly ProfileAgentAdapter[] = AGENTS.filter(hasProfile);

export function getAgent(id: string): AgentAdapter | undefined {
  return Object.hasOwn(ADAPTERS, id) ? ADAPTERS[id as AgentId] : undefined;
}

export function getProfileAgent(id: string): ProfileAgentAdapter | undefined {
  return PROFILE_AGENTS.find((agent) => agent.id === id);
}

/**
 * タブの mode で起動するエージェント。
 * terminal は自動では起動しないが、Run ボタンで起動するのは claude
 */
export function getAgentForMode(mode: TabMode | undefined): AgentAdapter {
  if (mode === 'codex') return codexAdapter;
  if (mode === 'opencode') return opencodeAdapter;
  return claudeAdapter;
}
