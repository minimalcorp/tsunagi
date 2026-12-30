'use client';

import { useRef, useState } from 'react';
import { SquareTerminal } from 'lucide-react';
import type { OrgSummary } from '@minimalcorp/tsunagi-shared';
import { TerminalView } from '@/components/TerminalView';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getFocusTarget, setPaneFocusTarget } from '@/lib/focus-target';

/**
 * repo のフォルダで `claude` を開く。Claude Code は信頼していない repo のセッションを claude agents から
 * 始められず、そのフォルダで一度 `claude` を起動して確認に答える必要があるため
 */
export function RepoClaudeMenu({ org }: { org: OrgSummary }) {
  const [repo, setRepo] = useState<string | null>(null);
  const editorWasTargetRef = useRef(false);

  // 開いている間は、裏のエディタではなくこの端末がフォーカスを受ける
  const open = (name: string) => {
    editorWasTargetRef.current = getFocusTarget() === 'editor';
    setPaneFocusTarget('terminal');
    setRepo(name);
  };
  const close = () => {
    if (editorWasTargetRef.current) setPaneFocusTarget('editor');
    setRepo(null);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="icon-lg"
              title="repo の claude を開く（初めて使う repo の信頼の確認）"
              aria-label="repo の claude を開く"
            />
          }
        >
          <SquareTerminal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-y-auto">
          {org.repos.map(({ name }) => (
            <DropdownMenuItem key={name} onClick={() => open(name)}>
              <span className="truncate">{name}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {repo && (
        <Dialog
          open
          // Esc は claude の操作に使う
          dismissOnEsc={false}
          onOpenChange={({ open }) => {
            if (!open) close();
          }}
          title={`${org.name}/${repo}`}
          fullScreen
        >
          <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
            <TerminalView
              tabId={`org:${org.name}/${repo}`}
              isActive
              onStatusChange={(_tabId, status) => {
                // claude を終えたら、会社の画面に戻る
                if (status === 'exited') close();
              }}
            />
          </div>
        </Dialog>
      )}
    </>
  );
}
