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
import { ownerPagePath } from '@/lib/tab-owner';

/** その Space・会社の画面を開いていて、ウィンドウを見ている（通知しなくても気づける） */
function isWatching(pagePath: string, pathname: string): boolean {
  return document.visibilityState === 'visible' && document.hasFocus() && pathname === pagePath;
}

/**
 * エージェントの完了・エラー・応答待ちを通知する（ルートに 1 つだけ置く）。
 * 表示するかは設定（全体 / 種類ごと）と通知の許可で決め、クリックでその Space・会社のタブを開く。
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
      const message = toNotificationMessage(event);
      if (isWatching(ownerPagePath(message.target.owner), pathnameRef.current)) return;
      notifier.notify(message);
    };
    socket.on('agent-notify', handleNotify);
    const unsubscribeActivate = notifier.onActivate((target) => {
      // 同じ Space を開いていればタブだけ切り替える（URL が変わらず読み込み直されないため）
      const pagePath = ownerPagePath(target.owner);
      if (pathnameRef.current === pagePath) {
        requestOpenTab(target);
      } else if (target.owner.kind === 'org') {
        router.push(pagePath);
      } else {
        router.push(`${pagePath}?tab=${encodeURIComponent(target.tabId)}`);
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
