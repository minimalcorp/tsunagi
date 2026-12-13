'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Circle,
  ListX,
  Loader2,
  MessageSquare,
  Plus,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { Task } from '@minimalcorp/tsunagi-shared';
import { activityKind, unreadKind, type UnreadKind } from '@/lib/agent-status';
import { groupByOwnerRepo } from '@/lib/sidebar-order';
import { useLiveTasks } from '@/hooks/useLiveTasks';
import { useSidebarTaskList, type SidebarTaskListState } from '@/hooks/useSidebarTaskList';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LazyTaskDialog } from '@/components/LazyTaskDialog';
import { Dialog } from '@/components/ui/Dialog';
import { DialogClose } from '@/components/ui/dialog-primitives';
import { OwnerAvatar } from './OwnerAvatar';
import { SwipeToRemove } from './SwipeToRemove';
import { cn } from '@/lib/utils';

type AgentState = 'running' | 'waiting' | 'error' | 'success';

/** 実行ステータスのアイコン。判定・色は TaskCard の AgentStatusIndicator と揃える */
export const AGENT_STATE: Record<
  AgentState,
  { icon: LucideIcon; className: string; label: string }
> = {
  running: { icon: Loader2, className: 'text-primary animate-spin', label: 'Running' },
  waiting: { icon: MessageSquare, className: 'text-warning', label: 'Waiting for your input' },
  error: { icon: XCircle, className: 'text-destructive', label: 'Failed' },
  success: { icon: CheckCircle2, className: 'text-success', label: 'Finished' },
};

export const IDLE_STATE = { icon: Circle, className: 'text-muted-foreground', label: 'Idle' };

/** 削除中（worktree の削除が終わるまで）。行は操作できない */
const DELETING_STATE = {
  icon: Loader2,
  className: 'text-muted-foreground animate-spin',
  label: 'Deleting…',
};

/** 未読マーカー（行左端のバー）の色とラベル。TaskCard と揃える */
export const UNREAD_MARKER: Record<UnreadKind, { className: string; label: string }> = {
  success: { className: 'bg-unread-success', label: 'Finished, not opened yet' },
  error: { className: 'bg-unread-error', label: 'Failed, not opened yet' },
  waiting: { className: 'bg-unread-waiting', label: 'Waiting for your input' },
};

export function agentState(tabs: Task['tabs']): AgentState | null {
  if (!tabs || tabs.length === 0) return null;
  if (tabs.some((t) => t.status === 'running')) return 'running';
  if (tabs.some((t) => t.status === 'waiting')) return 'waiting';
  if (tabs.some((t) => t.status === 'error')) return 'error';
  if (tabs.every((t) => t.status === 'success')) return 'success';
  return null;
}

/**
 * タスクの現在の状態を一覧に反映する。
 * - 実行中・未読になったタスクを追加する（外したタスクは状態に関わらず追加しない）
 * - 存在しなくなったタスクを取り除く
 * 変化がなければ同じ参照を返す。
 */
function reconcile(state: SidebarTaskListState, tasks: Task[]): SidebarTaskListState {
  const ids = new Set(tasks.map((t) => t.id));
  const shown = state.shown.filter((id) => ids.has(id));
  const hidden = state.hidden.filter((id) => ids.has(id));
  const hiddenSet = new Set(hidden);

  for (const task of tasks) {
    if (hiddenSet.has(task.id)) continue;
    if (activityKind(task) && !shown.includes(task.id)) shown.push(task.id);
  }

  const unchanged =
    shown.length === state.shown.length &&
    shown.every((id, i) => id === state.shown[i]) &&
    hidden.length === state.hidden.length;
  return unchanged ? state : { ...state, shown, hidden };
}

export function subscribeHover(onChange: () => void) {
  const mql = window.matchMedia('(hover: hover)');
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

interface ActiveTasksSidebarProps {
  /** 表示中のタスクID（未選択なら undefined） */
  currentTaskId?: string;
}

/**
 * タスク詳細ページ左端のタスク一覧。
 * 実行中・未読になったタスクを追加し、ユーザーが外すまで残す（一覧は localStorage で全タブ共有）。
 * 状態の追従は全タスクを対象にし（useLiveTasks）、表示だけを絞り込む。
 */
export function ActiveTasksSidebar({ currentTaskId }: ActiveTasksSidebarProps) {
  const router = useRouter();
  const { tasks, isLoading } = useLiveTasks();
  const { state: storedState, update } = useSidebarTaskList();

  // 取得前は全タスクが存在しない扱いになって一覧が消えるため、取得後にだけ反映する
  const state = useMemo(
    () => (isLoading ? storedState : reconcile(storedState, tasks)),
    [isLoading, storedState, tasks]
  );
  useEffect(() => {
    if (state !== storedState) update((prev) => reconcile(prev, tasks));
  }, [state, storedState, tasks, update]);

  // owner → repo → タイトル順。状態では並べ替えない（実行中に行が動かないように）
  const groups = useMemo(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const shown = state.shown.map((id) => byId.get(id)).filter((t): t is Task => Boolean(t));
    return groupByOwnerRepo(shown);
  }, [tasks, state.shown]);
  const rows = useMemo(() => groups.flatMap((g) => g.repos.flatMap((r) => r.items)), [groups]);

  const [openId, setOpenId] = useState<string | null>(null);
  const [clearTargets, setClearTargets] = useState<string[] | null>(null);
  /** 「+」から作成ダイアログを開いた repo */
  // repo を省略すると owner で絞り込んだ状態でリポジトリを選ばせる
  const [addTaskTarget, setAddTaskTarget] = useState<{ owner: string; repo?: string } | null>(null);
  /**
   * 作成したタスクを一覧に表示して開く。一覧（tasks）に届く前に足すと reconcile で消えるため、
   * 未着なら届いた時点で開く（作成の通知は socket と API 応答のどちらが先にも届きうる）
   */
  const tasksRef = useRef(tasks);
  useEffect(() => {
    tasksRef.current = tasks;
  });
  const pendingCreatedIdRef = useRef<string | null>(null);
  const openCreatedTask = useCallback(
    (taskId: string) => {
      update((prev) => ({
        ...prev,
        shown: prev.shown.includes(taskId) ? prev.shown : [...prev.shown, taskId],
        hidden: prev.hidden.filter((id) => id !== taskId),
      }));
      router.replace(`/tasks/${taskId}`);
    },
    [update, router]
  );
  useEffect(() => {
    const taskId = pendingCreatedIdRef.current;
    if (!taskId || !tasks.some((t) => t.id === taskId)) return;
    pendingCreatedIdRef.current = null;
    openCreatedTask(taskId);
  }, [tasks, openCreatedTask]);
  const handleCreated = (task: Task) => {
    if (tasksRef.current.some((t) => t.id === task.id)) openCreatedTask(task.id);
    else pendingCreatedIdRef.current = task.id;
  };

  // スワイプ操作のヒント: ホバーできる端末では最初にホバーした行、タッチ端末では最初に表示された行で一度だけ
  const canHover = useSyncExternalStore(
    subscribeHover,
    () => window.matchMedia('(hover: hover)').matches,
    () => true
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const hintId = state.hintSeen
    ? null
    : canHover
      ? rows.some((t) => t.id === hoveredId)
        ? hoveredId
        : null
      : (rows[0]?.id ?? null);

  const removeTasks = (ids: string[]) => {
    update((prev) => ({
      ...prev,
      shown: prev.shown.filter((id) => !ids.includes(id)),
      hidden: [...prev.hidden, ...ids.filter((id) => !prev.hidden.includes(id))],
    }));
  };

  /** 一括で外す確認ダイアログを開く（対象は開いた時点の全タスク） */
  const openClearDialog = () => {
    if (rows.length > 0) setClearTargets(rows.map((t) => t.id));
  };

  const renderRow = (task: Task) => {
    const isCurrent = task.id === currentTaskId;
    const isDeleting = Boolean(task.deletedAt);
    const agent = agentState(task.tabs);
    const {
      icon: Icon,
      className,
      label,
    } = isDeleting ? DELETING_STATE : agent ? AGENT_STATE[agent] : IDLE_STATE;
    let marker = unreadKind(task);
    if (isDeleting || (isCurrent && marker !== 'waiting')) marker = null;

    return (
      <li key={task.id}>
        <SwipeToRemove
          open={openId === task.id}
          onOpenChange={(open) =>
            setOpenId((prev) => (open ? task.id : prev === task.id ? null : prev))
          }
          onRemove={() => removeTasks([task.id])}
          hint={hintId === task.id}
          onHintEnd={() => update((prev) => ({ ...prev, hintSeen: true }))}
          onMouseEnter={() => !state.hintSeen && setHoveredId((prev) => prev ?? task.id)}
        >
          {marker && (
            <span
              role="img"
              aria-label={UNREAD_MARKER[marker].label}
              title={UNREAD_MARKER[marker].label}
              className={cn(
                'absolute left-0 top-1.5 bottom-1.5 z-10 w-[3px] rounded-r-[3px]',
                UNREAD_MARKER[marker].className
              )}
            />
          )}
          <button
            type="button"
            onClick={() => router.replace(`/tasks/${task.id}`)}
            disabled={isDeleting}
            aria-current={isCurrent ? 'page' : undefined}
            title={isDeleting ? label : undefined}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent',
              'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent',
              isCurrent && 'bg-accent'
            )}
          >
            <span role="img" aria-label={label} title={label} className="shrink-0">
              <Icon className={cn('size-3.5', className)} />
            </span>
            <span
              className="min-w-0 flex-1 truncate text-sm text-foreground"
              title={isDeleting ? undefined : task.title}
            >
              {task.title}
            </span>
          </button>
        </SwipeToRemove>
      </li>
    );
  };

  return (
    <aside className="hidden md:flex w-64 shrink-0 flex-col border-r border-border bg-background dark:bg-card">
      {/* 詳細ページのヘッダー（p-4 + h-8 の行 + border）と高さを揃える */}
      <div className="flex h-8 shrink-0 box-content items-center gap-2 border-b border-border bg-card p-4">
        <span className="text-sm font-medium text-foreground">Tasks</span>
        <Badge variant="secondary">{rows.length}</Badge>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto text-muted-foreground hover:text-foreground"
          aria-label="Clear list"
          title="Clear list"
          disabled={rows.length === 0}
          onClick={openClearDialog}
        >
          <ListX />
        </Button>
      </div>

      {rows.length === 0 ? (
        <p className="p-4 text-center text-xs text-muted-foreground">No tasks</p>
      ) : (
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {/* owner の区切りは余白だけ、repo は名前のラベルだけで表す */}
          {groups.map((group, i) => (
            <section
              key={group.owner}
              aria-label={group.owner}
              className={cn(i < groups.length - 1 && 'pb-7')}
            >
              <div className="sticky top-0 z-20 -mx-2 flex h-8 items-center gap-2 bg-background pr-2.5 pl-4 dark:bg-card">
                <OwnerAvatar owner={group.owner} />
                <span className="min-w-0 truncate text-xs font-semibold text-foreground">
                  {group.owner}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="ml-auto shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={`New task in ${group.owner}`}
                  title={`New task in ${group.owner}`}
                  onClick={() => setAddTaskTarget({ owner: group.owner })}
                >
                  <Plus />
                </Button>
              </div>
              {group.repos.map((repo) => (
                <div key={repo.repo}>
                  {/* 上の余白を広く取り、repo 名を下のタスクに寄せる。「+」は -my-1 で行の高さを変えない */}
                  <div className="group/repo flex items-center gap-1 pt-2.5 pr-0.5 pb-1 pl-2">
                    <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                      {repo.repo}
                    </p>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className={cn(
                        '-my-1 shrink-0 text-muted-foreground hover:text-foreground',
                        // hover できない端末では常に表示する
                        canHover &&
                          'opacity-0 group-hover/repo:opacity-100 focus-visible:opacity-100'
                      )}
                      aria-label={`New task in ${group.owner}/${repo.repo}`}
                      title={`New task in ${group.owner}/${repo.repo}`}
                      onClick={() => setAddTaskTarget({ owner: group.owner, repo: repo.repo })}
                    >
                      <Plus />
                    </Button>
                  </div>
                  <ul className="space-y-0.5">{repo.items.map(renderRow)}</ul>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}

      <LazyTaskDialog
        mode="create"
        isOpen={addTaskTarget !== null}
        onClose={() => setAddTaskTarget(null)}
        defaultRepo={
          addTaskTarget?.repo ? { owner: addTaskTarget.owner, repo: addTaskTarget.repo } : undefined
        }
        defaultOwner={addTaskTarget?.owner}
        onCreated={handleCreated}
      />

      <Dialog
        open={clearTargets !== null}
        onOpenChange={(details) => !details.open && setClearTargets(null)}
        title="Clear list"
        maxWidth="md"
        showCloseButton={false}
      >
        <div className="space-y-4">
          <p className="text-foreground">
            Remove {clearTargets?.length} task{clearTargets?.length === 1 ? '' : 's'} from this
            list?
          </p>
          <p className="text-sm text-muted-foreground">
            The tasks themselves are not deleted. Removed tasks stay hidden until you show them
            again from the task page.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <DialogClose render={<Button variant="outline" className="cursor-pointer" />}>
              Cancel
            </DialogClose>
            <Button
              variant="destructive"
              className="cursor-pointer"
              onClick={() => {
                if (clearTargets) removeTasks(clearTargets);
                setClearTargets(null);
              }}
            >
              Clear
            </Button>
          </div>
        </div>
      </Dialog>
    </aside>
  );
}
