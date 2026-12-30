'use client';

import type { ComponentType } from 'react';
import { Columns2, SquarePen, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { TaskViewMode } from '@/hooks/useTaskViewMode';
import { cn } from '@/lib/utils';

type ToggleIcon = ComponentType<{ className?: string }>;

const OPTIONS: { mode: TaskViewMode; label: string; icon: ToggleIcon }[] = [
  { mode: 'terminal', label: 'Terminal only', icon: SquareTerminal },
  { mode: 'split', label: 'Terminal and editor', icon: Columns2 },
  { mode: 'editor', label: 'Editor only', icon: SquarePen },
];

interface TaskViewModeToggleProps {
  mode: TaskViewMode;
  canSplit: boolean;
  onChange: (mode: TaskViewMode) => void;
  /** ボタンの大きさ。他の小さいボタンと並べるときは icon-xs */
  size?: 'icon-xs' | 'icon-lg';
  /** 端末で動くものが決まっている画面では、そのアイコンと名前を出す */
  terminal?: { label: string; Icon: ToggleIcon };
}

export function TaskViewModeToggle({
  mode,
  canSplit,
  onChange,
  size = 'icon-xs',
  terminal,
}: TaskViewModeToggleProps) {
  const options = canSplit ? OPTIONS : OPTIONS.filter((option) => option.mode !== 'split');
  return (
    <div
      className="flex shrink-0 items-center rounded-md border border-input"
      role="group"
      aria-label="View mode"
    >
      {options.map(({ mode: value, ...option }) => {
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
              'rounded-none first:rounded-l-md last:rounded-r-md',
              mode === value ? 'bg-accent text-foreground' : 'text-muted-foreground'
            )}
          >
            <Icon className={size === 'icon-xs' ? 'size-3.5' : 'size-4'} />
          </Button>
        );
      })}
    </div>
  );
}
