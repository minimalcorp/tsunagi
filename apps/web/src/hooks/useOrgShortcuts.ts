'use client';

import { useEffect, useEffectEvent, useState } from 'react';

/** 番号で開ける会社の数（1〜9 のキー） */
const MAX_SHORTCUTS = 9;

/** 一覧の index 番目の会社を開く番号。10 個目以降は null */
export function orgShortcutNumber(index: number): number | null {
  return index < MAX_SHORTCUTS ? index + 1 : null;
}

function isHolding(e: KeyboardEvent): boolean {
  return e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
}

function isDialogOpen(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

/**
 * Ctrl+Shift+1〜9 で一覧の会社を開く。戻り値は Ctrl+Shift を押している間 true。
 * Claude Code の既定のキーとは重ならない（Alt+1〜9 は claude agents が使う）
 */
export function useOrgShortcuts(onSelect: (index: number) => void): boolean {
  const [holding, setHolding] = useState(false);
  const select = useEffectEvent(onSelect);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const active = isHolding(e) && !isDialogOpen();
      setHolding(active);
      // Shift で文字が変わり、配列でも異なるため、キーの位置で判定する
      const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (!active || !digit || e.isComposing) return;
      // 端末には送らない（US 配列の Ctrl+Shift+2 は、xterm が NUL を送る）
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) select(Number(digit) - 1);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!isHolding(e)) setHolding(false);
    };
    // 別のウィンドウに移ると keyup が届かない
    const onBlur = () => setHolding(false);

    // 端末やエディタより先に受け取るため、capture で登録する
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  return holding;
}
