'use client';

import { Settings, RefreshCw } from 'lucide-react';
import Image from 'next/image';
import { ThemeToggle } from './ThemeToggle';
import { UpdateIndicator } from './UpdateIndicator';
import { Button } from '@/components/ui/button';
import { BoardSpacesSwitch, spacesNeedingAttention } from './BoardSpacesSwitch';
import { useLiveSpaces } from '@/hooks/useLiveSpaces';
import logoIcon from '@/app/icon.png';

interface HeaderProps {
  onSettingsClick: () => void;
  onReload: () => void;
  nextStep?: 'clone' | 'env' | 'task' | 'complete';
  /** Settings ボタンの下に出す案内（閉じる操作付き） */
  settingsHint?: { message: string; onDismiss: () => void };
}

export function Header({
  onSettingsClick,
  onReload,
  nextStep = 'complete',
  settingsHint,
}: HeaderProps) {
  const getButtonHighlightClass = (step: string) => {
    if (nextStep === step) {
      return 'bg-primary text-primary-foreground border-primary shadow-lg ring-2 ring-primary hover:bg-primary/80 dark:hover:bg-primary/80';
    }
    return '';
  };

  // Spaces タブのバッジ（未確認の結果か許可待ちのある Space の数）
  const { spaces } = useLiveSpaces();

  return (
    <header className="h-14 border-b border-border flex items-center gap-3 px-4 bg-card">
      {/* Logo */}
      <h1 className="flex-shrink-0 flex items-center">
        <Image src={logoIcon} alt="Tsunagi" width={32} height={32} priority />
      </h1>

      <BoardSpacesSwitch current="board" attentionCount={spacesNeedingAttention(spaces)} />

      {/* Spacer */}
      <div className="flex-1" />

      <UpdateIndicator />

      {/* Theme Toggle */}
      <ThemeToggle />

      {/* Actions */}
      <div className="flex gap-1 flex-shrink-0">
        <Button
          variant="outline"
          size="icon-lg"
          onClick={onReload}
          className="active:scale-95"
          title="Reload"
        >
          <RefreshCw />
        </Button>

        <div className="relative">
          <Button
            variant="outline"
            size="icon-lg"
            onClick={onSettingsClick}
            className={`active:scale-95 ${getButtonHighlightClass('env')} ${settingsHint ? 'ring-[3px] ring-ring/50' : ''}`}
            title="Environment Settings"
          >
            <Settings />
          </Button>
          {nextStep === 'env' && (
            <div className="absolute top-full mt-2 right-[-2px] bg-tooltip backdrop-blur-sm border-2 border-warning text-foreground px-4 py-2 rounded text-base whitespace-nowrap animate-subtle-bounce z-[60] shadow-lg">
              Set up tokens or a local LLM
              <div className="absolute -top-1 right-[21px] w-2 h-2 bg-tooltip backdrop-blur-sm border-l-2 border-t-2 border-warning rotate-45" />
            </div>
          )}
          {nextStep !== 'env' && settingsHint && (
            <div
              role="status"
              className="absolute top-full mt-2 right-[-2px] w-72 bg-tooltip backdrop-blur-sm border-2 border-primary text-foreground px-4 py-3 rounded text-sm z-[60] shadow-lg"
            >
              <p>{settingsHint.message}</p>
              <div className="mt-2 flex justify-end">
                <Button variant="ghost" size="sm" onClick={settingsHint.onDismiss}>
                  OK
                </Button>
              </div>
              <div className="absolute -top-1 right-[21px] w-2 h-2 bg-tooltip backdrop-blur-sm border-l-2 border-t-2 border-primary rotate-45" />
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
