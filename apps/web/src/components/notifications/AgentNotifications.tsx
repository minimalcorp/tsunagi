'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AgentNotifyEvent } from '@minimalcorp/tsunagi-shared';
import { getSharedSocket } from '@/lib/socket';
import { getNotifier } from '@/lib/notifications/notifier';
import { toNotificationMessage } from '@/lib/notifications/message';
import { readNotificationSettings } from '@/lib/notifications/settings';
import { requestOpenTab } from '@/lib/notifications/open-tab';
import { startNotificationLeader } from '@/lib/notifications/leader';
import { readSidebarTaskList } from '@/hooks/useSidebarTaskList';

/** そのタスクの画面を開いていて、ウィンドウを見ている（通知しなくても気づける） */
function isWatching(taskId: string, pathname: string): boolean {
  return (
    document.visibilityState === 'visible' && document.hasFocus() && pathname === `/tasks/${taskId}`
  );
}

/**
 * エージェントの完了・エラー・応答待ちを通知する（ルートに 1 つだけ置く）。
 * 表示するかは設定（全体 / 種類ごと）と通知の許可で決め、クリックでそのタスク・タブを開く。
 * tsunagi を複数のウィンドウで開いていても、通知するのは最後に操作したウィンドウだけ
 */
export function AgentNotifications() {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const notifier = getNotifier();
    const socket = getSharedSocket();
    const leader = startNotificationLeader();
    const handleNotify = (event: AgentNotifyEvent) => {
      if (!leader.isLeader()) return;
      const settings = readNotificationSettings();
      if (!settings.enabled || !settings.kinds[event.kind]) return;
      if (notifier.getPermission() !== 'granted') return;
      // サイドバーから外した（非表示にした）タスクは通知しない
      if (readSidebarTaskList().hidden.includes(event.taskId)) return;
      if (isWatching(event.taskId, pathnameRef.current)) return;
      notifier.notify(toNotificationMessage(event));
    };
    socket.on('agent-notify', handleNotify);
    const unsubscribeActivate = notifier.onActivate((target) => {
      // 同じタスクを開いていればタブだけ切り替える（URL が変わらず読み込み直されないため）
      if (pathnameRef.current === `/tasks/${target.taskId}`) {
        requestOpenTab(target);
      } else {
        router.push(`/tasks/${target.taskId}?tab=${encodeURIComponent(target.tabId)}`);
      }
    });
    return () => {
      socket.off('agent-notify', handleNotify);
      unsubscribeActivate();
      leader.stop();
    };
  }, [router]);

  return null;
}
