'use client';

import { createContext, useContext } from 'react';
import type { Space } from '@minimalcorp/tsunagi-shared';

/** /spaces 配下のページで共有する Space 一覧と操作（layout が提供する） */
export interface SpacesContextValue {
  spaces: Space[];
  hasLoaded: boolean;
  openNewSpace: () => void;
  requestDelete: (space: Space) => void;
  attentionCount: number;
}

export const SpacesContext = createContext<SpacesContextValue | null>(null);

export function useSpaces(): SpacesContextValue {
  const value = useContext(SpacesContext);
  if (!value) throw new Error('useSpaces must be used inside /spaces layout');
  return value;
}
