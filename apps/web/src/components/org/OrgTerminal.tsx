'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { OrgSummary } from '@minimalcorp/tsunagi-shared';
import { ClaudeIcon } from '@/components/icons/BrandIcons';
import { EditorPane } from '@/components/task-detail/EditorPane';
import { TaskViewModeToggle } from '@/components/task-detail/TaskViewModeToggle';
import {
  TerminalView,
  type TerminalStatus,
  type TerminalViewHandle,
} from '@/components/TerminalView';
import { useTaskViewMode } from '@/hooks/useTaskViewMode';
import { registerFocusTarget, restoreFocus, setPaneFocusTarget } from '@/lib/focus-target';
import { cn } from '@/lib/utils';

/** 会社の画面で動くのは Claude だけ */
const CLAUDE_VIEW = { label: 'Claude only', Icon: ClaudeIcon };

const sessionIdOf = (org: string) => `org:${org}`;

interface OrgTerminalProps {
  name: string;
  /** 会社の一覧。会社を切り替えても、それぞれの下書きを残すのに使う */
  orgs: OrgSummary[];
}

/** 会社の `claude agents` と、そこへ送る文章を書くエディタ（表示の切り替えは Tasks / Spaces と共通） */
export function OrgTerminal({ name, orgs }: OrgTerminalProps) {
  const { mode, canSplit, setMode } = useTaskViewMode();
  const tabId = sessionIdOf(name);
  const terminalRef = useRef<TerminalViewHandle>(null);
  const [terminal, setTerminal] = useState<{ tabId: string; status: TerminalStatus } | null>(null);
  const draftIds = useMemo(() => orgs.map((org) => sessionIdOf(org.name)), [orgs]);
  const isEditorOnly = mode === 'editor';

  useEffect(() => registerFocusTarget('terminal', () => terminalRef.current?.focus()), []);

  // 会社の画面を離れたら戻り先を既定に戻す
  useEffect(() => () => setPaneFocusTarget('terminal'), []);

  // 片方しか表示しないモードはその表示先へ、左右分割は直前の場所へフォーカスを移す
  useEffect(() => {
    if (mode !== 'split') setPaneFocusTarget(mode);
    restoreFocus();
  }, [mode, tabId]);

  return (
    <div className="flex h-full flex-col bg-card">
      <div className="flex shrink-0 items-center justify-end border-b border-border px-2 py-1">
        <TaskViewModeToggle
          mode={mode}
          canSplit={canSplit}
          onChange={setMode}
          size="icon-lg"
          terminal={CLAUDE_VIEW}
        />
      </div>
      <div className="relative flex min-h-0 flex-1">
        {/* エディタのみでも端末は全幅のまま隠し、切り替えのたびに Claude の画面を描き直させない */}
        <div
          className={cn(
            'min-w-0',
            isEditorOnly ? 'invisible absolute inset-0' : 'relative flex-1 basis-0'
          )}
        >
          <TerminalView
            key={tabId}
            ref={terminalRef}
            tabId={tabId}
            isActive
            onStatusChange={(id, status) => setTerminal({ tabId: id, status })}
          />
        </div>
        {mode !== 'terminal' && (
          <div
            className={cn(
              'relative min-w-0 flex-1 basis-0',
              !isEditorOnly && 'border-l border-border'
            )}
          >
            <EditorPane
              draftId={tabId}
              draftIds={draftIds}
              canSend={terminal?.tabId === tabId && terminal.status === 'connected'}
              onSend={(text, submit) => terminalRef.current?.sendText(text, submit) ?? false}
            />
          </div>
        )}
      </div>
    </div>
  );
}
