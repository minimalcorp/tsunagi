'use client';

import { useEffect, useRef } from 'react';
import { getSharedSocket } from '@/lib/socket';

export interface FileChangedEvent {
  path: string;
  exists: boolean;
  mtimeMs: number | null;
}

/**
 * ファイルの変更を購読する（サーバーの fs.watch → Socket.IO）。
 * 再接続時はサーバー側の room が消えるので張り直す
 */
export function useFileWatch(realPath: string | null, onChange: (event: FileChangedEvent) => void) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!realPath) return;
    const socket = getSharedSocket();
    const watch = () => socket.emit('file:watch', { path: realPath });
    const onChanged = (event: FileChangedEvent) => {
      if (event.path === realPath) onChangeRef.current(event);
    };
    if (socket.connected) watch();
    socket.on('connect', watch);
    socket.on('file:changed', onChanged);
    return () => {
      socket.off('connect', watch);
      socket.off('file:changed', onChanged);
      socket.emit('file:unwatch', { path: realPath });
    };
  }, [realPath]);
}
