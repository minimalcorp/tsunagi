'use client';

import type { ComponentType } from 'react';
import { Columns2, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { TaskViewMode } from '@/hooks/useTaskViewMode';
import { cn } from '@/lib/utils';

type ToggleIcon = ComponentType<{ className?: string }>;

const OPTIONS: { mode: TaskViewMode; label: string; icon: ToggleIcon }[] = [
  { mode: 'terminal', label: 'Terminal only', icon: SquareTerminal },
  { mode: 'split', label: 'Terminal and editor', icon: Columns2 },
];

interface TaskViewModeToggleProps {
  mode: TaskViewMode;
  onChange: (mode: TaskViewMode) => void;
  /** ボタンの大きさ。他の小さいボタンと並べるときは icon-xs */
  size?: 'icon-xs' | 'icon-lg';
  /** 端末で動くものが決まっている画面では、そのアイコンと名前を出す */
  terminal?: { label: string; Icon: ToggleIcon };
}

/** 左右分割を選べない幅では選択肢が 1 つになるため、呼び出し側で表示しない */
export function TaskViewModeToggle({
  mode,
  onChange,
  size = 'icon-xs',
  terminal,
}: TaskViewModeToggleProps) {
  return (
    <div
      className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5"
      role="group"
      aria-label="View mode"
    >
      {OPTIONS.map(({ mode: value, ...option }) => {
        const custom = value === 'terminal' ? terminal : undefined;
        const label = custom?.label ?? option.label;
        const Icon = custom?.Icon ?? option.icon;
        return (
          <Button
            key={value}
            variant="ghost"
            size={size}
            title={label}
            aria-label={label}
            aria-pressed={mode === value}
            onClick={() => onChange(value)}
            className={cn(
              'rounded-sm',
              mode === value
                ? 'bg-background text-foreground shadow-xs hover:bg-background dark:hover:bg-background'
                : 'text-muted-foreground hover:bg-accent dark:hover:bg-accent'
            )}
          >
            <Icon className={size === 'icon-xs' ? 'size-3.5' : 'size-4'} />
          </Button>
        );
      })}
    </div>
  );
}
