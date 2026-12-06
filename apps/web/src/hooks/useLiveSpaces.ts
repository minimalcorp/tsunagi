'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { apiUrl } from '@/lib/api-url';
import { unreadForStatus } from '@/lib/agent-status';
import { getSharedSocket } from '@/lib/socket';
import { useTabStatusEvents } from '@/hooks/useTabStatusEvents';

interface SpaceEventCallbacks {
  onSpaceCreated?: (space: Space) => void;
  onSpaceUpdated?: (space: Space) => void;
  onSpaceDeleted?: (spaceId: string) => void;
  /** タブの増減・名前の変化 */
  onSpaceTabsChanged?: (space: Space) => void;
}

/** 共有 socket で space:* イベントを購読する（ボードの task:* とは別のイベント） */
export function useSpaceEvents(callbacks: SpaceEventCallbacks) {
  const callbacksRef = useRef(callbacks);
  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
  });

  useEffect(() => {
    const socket = getSharedSocket();
    const onCreated = ({ space }: { space: Space }) => callbacksRef.current.onSpaceCreated?.(space);
    const onUpdated = ({ space }: { space: Space }) => callbacksRef.current.onSpaceUpdated?.(space);
    const onDeleted = ({ spaceId }: { spaceId: string }) =>
      callbacksRef.current.onSpaceDeleted?.(spaceId);
    const onTabsChanged = ({ space }: { space: Space }) =>
      callbacksRef.current.onSpaceTabsChanged?.(space);

    socket.on('space:created', onCreated);
    socket.on('space:updated', onUpdated);
    socket.on('space:deleted', onDeleted);
    socket.on('space:tabs-changed', onTabsChanged);
    return () => {
      socket.off('space:created', onCreated);
      socket.off('space:updated', onUpdated);
      socket.off('space:deleted', onDeleted);
      socket.off('space:tabs-changed', onTabsChanged);
    };
  }, []);
}

/** ページ遷移を跨いで保持する直近の全 Space（stale-while-revalidate） */
let spacesCache: Space[] | null = null;

/** 全 Space を取得し、Space・タブの変化をリアルタイムに反映し続ける（useLiveTasks の Space 版） */
export function useLiveSpaces(callbacks: SpaceEventCallbacks = {}) {
  const [spaces, setSpaces] = useState<Space[]>(() => spacesCache ?? []);
  const [hasLoaded, setHasLoaded] = useState(spacesCache !== null);
  const callbacksRef = useRef(callbacks);
  useLayoutEffect(() => {
    callbacksRef.current = callbacks;
  });

  useEffect(() => {
    if (hasLoaded) spacesCache = spaces;
  }, [spaces, hasLoaded]);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/spaces'));
      if (!res.ok) throw new Error('Failed to fetch spaces');
      const data = await res.json();
      setSpaces(data.data.spaces);
      setHasLoaded(true);
    } catch (error) {
      console.error('Failed to load spaces:', error);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const allTabIds = useMemo(() => spaces.flatMap((s) => s.tabs.map((tab) => tab.tab_id)), [spaces]);

  useTabStatusEvents(allTabIds, (tabId, status) => {
    // 未読はリアルタイムでは status しか流れてこないため、サーバーと同じルールで導出する
    const unread = unreadForStatus(status);
    const now = new Date().toISOString();
    setSpaces((prev) =>
      prev.map((space) =>
        space.tabs.some((tab) => tab.tab_id === tabId)
          ? {
              ...space,
              tabs: space.tabs.map((tab) =>
                tab.tab_id === tabId
                  ? { ...tab, status, updatedAt: now, ...(unread !== undefined && { unread }) }
                  : tab
              ),
            }
          : space
      )
    );
  });

  const upsert = (space: Space) =>
    setSpaces((prev) =>
      prev.some((s) => s.id === space.id)
        ? prev.map((s) => (s.id === space.id ? space : s))
        : [...prev, space]
    );

  useSpaceEvents({
    onSpaceCreated: (space) => {
      upsert(space);
      callbacksRef.current.onSpaceCreated?.(space);
    },
    onSpaceUpdated: (space) => {
      upsert(space);
      callbacksRef.current.onSpaceUpdated?.(space);
    },
    onSpaceDeleted: (spaceId) => {
      setSpaces((prev) => prev.filter((s) => s.id !== spaceId));
      callbacksRef.current.onSpaceDeleted?.(spaceId);
    },
    onSpaceTabsChanged: (space) => {
      upsert(space);
      callbacksRef.current.onSpaceTabsChanged?.(space);
    },
  });

  return { spaces, hasLoaded, reload };
}
