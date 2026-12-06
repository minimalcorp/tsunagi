import type { TabMode } from '@minimalcorp/tsunagi-shared';
import { claudeAdapter } from './claude.js';
import { codexAdapter } from './codex.js';
import { opencodeAdapter } from './opencode.js';
import type { AgentAdapter, AgentId, ProfileAgentAdapter } from './types.js';

export * from './types.js';
export { getAgentAvailability } from './cli.js';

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

/** ログイン不要のエージェント（OpenCode）。CLI があればすぐ使える */
export const NO_LOGIN_AGENTS: readonly AgentAdapter[] = AGENTS.filter(
  (agent) => !hasProfile(agent)
);

export function getAgent(id: string): AgentAdapter | undefined {
  return Object.hasOwn(ADAPTERS, id) ? ADAPTERS[id as AgentId] : undefined;
}

export function getProfileAgent(id: string): ProfileAgentAdapter | undefined {
  const agent = getAgent(id);
  return agent && hasProfile(agent) ? agent : undefined;
}

/**
 * タブの mode で起動するエージェント。
 * terminal は自動では起動しないが、Run ボタンで起動するのは claude
 */
export function getAgentForMode(mode: TabMode | undefined): AgentAdapter {
  return (mode && getAgent(mode)) || claudeAdapter;
}
