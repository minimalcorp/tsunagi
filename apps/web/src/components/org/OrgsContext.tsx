'use client';

import { createContext, useContext } from 'react';

interface OrgsContextValue {
  /** 会社・repo を追加するダイアログを開く。org を渡すとその会社を選んだ状態にする */
  openAdd: (org?: string) => void;
}

export const OrgsContext = createContext<OrgsContextValue>({ openAdd: () => {} });

export const useOrgActions = () => useContext(OrgsContext);
