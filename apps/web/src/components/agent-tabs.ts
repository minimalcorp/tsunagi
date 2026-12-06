import type { ComponentType } from 'react';
import type { AgentId, TabMode } from '@minimalcorp/tsunagi-shared';
import { ClaudeIcon, CodexIcon, OpenCodeIcon } from '@/components/icons/BrandIcons';

/** タブで起動するエージェントの表示情報（タブ作成ボタン・タブのアイコン・Run ボタンの表示に使う） */
export interface AgentTabMeta {
  agent: AgentId;
  label: string;
  Icon: ComponentType<{ className?: string }>;
  /**
   * Esc での中断をエージェント自身が hook で通知するか。通知しない（Claude）なら、
   * running / waiting 中の Esc をクライアントが中断として通知する
   */
  reportsInterrupt: boolean;
}

export const AGENT_TABS: readonly AgentTabMeta[] = [
  { agent: 'claude', label: 'Claude Code', Icon: ClaudeIcon, reportsInterrupt: false },
  { agent: 'codex', label: 'Codex', Icon: CodexIcon, reportsInterrupt: true },
  // OpenCode はローカルLLM（Ollama / LM Studio）で動かす。推論サーバーとモデルはユーザーが用意する
  { agent: 'opencode', label: 'OpenCode', Icon: OpenCodeIcon, reportsInterrupt: true },
];

/**
 * タブの mode で起動するエージェント（サーバーの getAgentForMode と同じ規則）。
 * terminal / file タブの Run で起動するのは Claude
 */
export function agentTabForMode(mode: TabMode | undefined): AgentTabMeta {
  return AGENT_TABS.find((meta) => meta.agent === mode) ?? AGENT_TABS[0];
}

/** エージェントのタブ作成ボタン。disabledReason があれば無効化して title に出す */
export interface AgentTabOption extends AgentTabMeta {
  disabledReason?: string;
}
