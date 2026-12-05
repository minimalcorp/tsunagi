'use client';

import { useEffect, useState, type TransitionEvent } from 'react';
import { ArrowRight, CircleCheck } from 'lucide-react';
import { useUpdatePhase, useUpdateStatus } from '@/components/UpdateStatusProvider';
import type { UpdatePhase } from '@/components/UpdateStatusProvider';
import { cn } from '@/lib/utils';
import { TsunagiMark } from './TsunagiMark';
import styles from './tsunagi-mark.module.css';

const MARK_CLASS = 'h-[109px] w-[168px]';

function reload() {
  window.location.reload();
}

/** 更新の再起動中は、背後の画面をフォーカス・操作できないようにする */
export function UpdateBlocker({ children }: { children: React.ReactNode }) {
  const phase = useUpdatePhase();
  return (
    <div className="contents" inert={phase !== 'idle'}>
      {children}
    </div>
  );
}

/** 更新の再起動中に全画面を覆い、ロゴを進捗として表示する。完了したら画面を読み直す */
export function UpdateOverlay() {
  const phase = useUpdatePhase();
  if (phase === 'idle') return null;
  return <UpdateOverlayContent phase={phase} />;
}

function UpdateOverlayContent({ phase }: { phase: Exclude<UpdatePhase, 'idle'> }) {
  const status = useUpdateStatus();
  // 100% まで描き終えたら、完了のアニメーションを 1 周流す
  const [celebrating, setCelebrating] = useState(false);

  const from = status?.current;
  const ready = status?.autoUpdate.state === 'ready' && status.autoUpdate.version;
  const to = ready ? status.autoUpdate.version : status?.latest;

  // 動きを減らす設定ではアニメーションを待たずに読み直す
  useEffect(() => {
    if (phase === 'complete' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      reload();
    }
  }, [phase]);

  const handleTransitionEnd = (event: TransitionEvent<HTMLDivElement>) => {
    if (
      event.target === event.currentTarget &&
      event.propertyName === '--tsunagi-progress' &&
      phase === 'complete'
    ) {
      setCelebrating(true);
    }
  };

  const stepLabel =
    phase === 'stopping'
      ? `Shutting down${from ? ` v${from}` : ''}…`
      : `Starting${to ? ` v${to}` : ''}…`;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="update-overlay-title"
      aria-describedby="update-overlay-description"
      data-phase={phase}
      onTransitionEnd={handleTransitionEnd}
      className={cn(
        styles.overlay,
        'fixed inset-0 z-[100] flex items-center justify-center bg-background/85 px-4 backdrop-blur-md animate-fade-in'
      )}
    >
      <div className="flex w-[380px] max-w-full flex-col items-center gap-6 text-center">
        {celebrating ? (
          <TsunagiMark mode="pass" className={MARK_CLASS} onAnimationEnd={reload} />
        ) : (
          <TsunagiMark mode="progress" className={MARK_CLASS} />
        )}

        {phase === 'complete' ? (
          <div className="flex flex-col items-center gap-2 animate-fade-in">
            <div className="flex items-center gap-2">
              <CircleCheck className="size-5 text-success" />
              <h2 id="update-overlay-title" className="text-xl font-semibold">
                Updated{to && <span className="font-mono font-medium"> to v{to}</span>}
              </h2>
            </div>
            <p id="update-overlay-description" className="text-sm text-muted-foreground">
              Reloading tsunagi…
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center gap-2">
              <h2 id="update-overlay-title" className="text-xl font-semibold">
                Updating tsunagi
              </h2>
              {from && to && from !== to && (
                <div className="flex items-center gap-2 font-mono text-sm text-muted-foreground">
                  <span>v{from}</span>
                  <ArrowRight className="size-3.5" aria-label="to" />
                  <span className="text-foreground">v{to}</span>
                </div>
              )}
            </div>
            <div
              role="progressbar"
              aria-label="Update progress"
              aria-valuetext={stepLabel}
              className="flex flex-col items-center gap-1"
            >
              <span
                aria-hidden="true"
                className={cn(styles.percent, 'font-mono text-3xl font-medium tabular-nums')}
              />
              <span aria-live="polite" className="text-sm text-muted-foreground">
                {stepLabel}
              </span>
            </div>
            <p id="update-overlay-description" className="text-xs text-muted-foreground">
              tsunagi can’t be used until the update finishes.
              <br />
              Keep this tab open.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
