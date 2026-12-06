'use client';

import { useState, type ReactNode } from 'react';
import { BellRing, Check, CircleCheck, Info, Lock, MessageCircleQuestion } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { DialogTitle } from '@/components/ui/dialog-primitives';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getNotifier } from '@/lib/notifications/notifier';
import { TEST_NOTIFICATION } from '@/lib/notifications/message';
import {
  updateNotificationSettings,
  useNotificationPermission,
  useNotificationSettings,
} from '@/lib/notifications/settings';

type Step = 'intro' | 'waiting' | 'done' | 'blocked';

interface NotificationOnboardingDialogProps {
  /** スキップしたとき（あとから Settings で有効にできることを案内する） */
  onSkip: () => void;
}

/**
 * セットアップの最後（任意）のステップ。通知でできることを先に説明し、
 * 「通知を有効にする」を選んだときだけブラウザの確認を出す。表示は 1 回だけ（回答をブラウザに記録）
 */
export function NotificationOnboardingDialog({ onSkip }: NotificationOnboardingDialogProps) {
  const settings = useNotificationSettings();
  const permission = useNotificationPermission();
  const [step, setStep] = useState<Step>('intro');

  // 案内するのは未回答で、許可がまだ決まっていないときだけ。案内を始めたら最後まで出す
  const visible =
    !settings.onboarded && (step !== 'intro' || (permission === 'default' && !settings.enabled));
  if (!visible) return null;

  const finish = () => updateNotificationSettings((s) => ({ ...s, onboarded: true }));

  const skip = () => {
    finish();
    onSkip();
  };

  const enable = async () => {
    setStep('waiting');
    const result = await getNotifier().requestPermission();
    if (result === 'granted') {
      updateNotificationSettings((s) => ({ ...s, enabled: true }));
      getNotifier().notify(TEST_NOTIFICATION);
      setStep('done');
    } else if (result === 'default') {
      // 確認を選ばずに閉じた（ブロックはされていない）。最初の案内に戻す
      setStep('intro');
    } else {
      setStep('blocked');
    }
  };

  const handleOpenChange = ({ open }: { open: boolean }) => {
    if (open) return;
    // ブラウザの確認を待っている間は閉じない。案内の途中で閉じたらスキップと同じ
    if (step === 'intro') skip();
    else if (step !== 'waiting') finish();
  };

  return (
    <Dialog open onOpenChange={handleOpenChange} maxWidth="md" showCloseButton={false}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2.5">
          <div aria-hidden="true" className="grid flex-1 grid-cols-4 gap-1">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={cn('h-1 rounded-full', i < 3 ? 'bg-success' : 'bg-primary')}
              />
            ))}
          </div>
          <span className="text-xs text-muted-foreground">セットアップ 4 / 4（任意）</span>
        </div>

        {step === 'intro' && (
          <>
            <StepIcon className="bg-primary/10 text-primary">
              <BellRing className="size-5" />
            </StepIcon>
            <div className="space-y-1.5">
              <DialogTitle className="text-lg font-semibold text-foreground">
                作業の区切りを通知で受け取れます
              </DialogTitle>
              <p className="text-sm text-muted-foreground">
                エージェントは作業に時間がかかります。tsunagi
                の画面を開いていなくても、終わったときや質問してきたときにデスクトップ通知でお知らせします。
              </p>
            </div>
            <div aria-hidden="true" className="space-y-2">
              <SampleNotification
                icon={<CircleCheck className="size-4 text-success" />}
                title="完了: ログイン画面のバリデーション修正"
                body="minimalcorp/tsunagi ・ クリックで開く"
              />
              <SampleNotification
                icon={<MessageCircleQuestion className="size-4 text-info" />}
                title="応答待ち: API のエラー形式の確認"
                body="minimalcorp/tsunagi ・ 回答待ち"
              />
            </div>
            <p className="flex gap-2 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" />
              スキップしても、あとから Settings › Notifications でいつでも有効にできます。
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={skip}>
                スキップ
              </Button>
              <Button onClick={() => void enable()}>通知を有効にする</Button>
            </div>
          </>
        )}

        {step === 'waiting' && (
          <div className="space-y-1.5 py-2">
            <DialogTitle className="text-lg font-semibold text-foreground">
              ブラウザの確認で「許可」を選んでください
            </DialogTitle>
            <p className="text-sm text-muted-foreground">
              アドレスバーの近くにブラウザの確認が表示されています。
            </p>
          </div>
        )}

        {step === 'done' && (
          <>
            <StepIcon className="bg-success/10 text-success">
              <Check className="size-5" />
            </StepIcon>
            <div className="space-y-1.5">
              <DialogTitle className="text-lg font-semibold text-foreground">
                通知を有効にしました
              </DialogTitle>
              <p className="text-sm text-muted-foreground">
                テスト通知を送りました。届かない場合は OS
                の通知設定（集中モードなど）を確認してください。通知する種類は Settings ›
                Notifications で変えられます。
              </p>
            </div>
            <div className="flex justify-end">
              <Button onClick={finish}>はじめる</Button>
            </div>
          </>
        )}

        {step === 'blocked' && (
          <>
            <StepIcon className="bg-warning/10 text-warning">
              <Lock className="size-5" />
            </StepIcon>
            <div className="space-y-1.5">
              <DialogTitle className="text-lg font-semibold text-foreground">
                通知は許可されませんでした
              </DialogTitle>
              <p className="text-sm text-muted-foreground">
                あとで使いたくなったら、ブラウザのサイト設定で通知を許可してください。手順は
                Settings › Notifications に載っています。
              </p>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" onClick={finish}>
                閉じる
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

function StepIcon({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div className={cn('flex size-11 items-center justify-center rounded-full', className)}>
      {children}
    </div>
  );
}

function SampleNotification({
  icon,
  title,
  body,
}: {
  icon: ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="flex gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-sm">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-foreground">{title}</span>
        <span className="truncate text-muted-foreground">{body}</span>
      </span>
    </div>
  );
}
