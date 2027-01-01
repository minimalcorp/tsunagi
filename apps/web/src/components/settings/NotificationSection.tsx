'use client';

import { useId, type ReactNode } from 'react';
import { CircleCheck, CircleX, Info, Lock, MessageCircleQuestion, Send } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AgentNotifyKind } from '@minimalcorp/tsunagi-shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { toaster } from '@/lib/toaster';
import { cn } from '@/lib/utils';
import { getNotifier } from '@/lib/notifications/notifier';
import { TEST_NOTIFICATION } from '@/lib/notifications/message';
import {
  updateNotificationSettings,
  useNotificationPermission,
  useNotificationSettings,
} from '@/lib/notifications/settings';
import type { NotifyPermission } from '@/lib/notifications/types';

const KINDS: {
  kind: AgentNotifyKind;
  label: string;
  description: string;
  icon: LucideIcon;
  iconClass: string;
}[] = [
  {
    kind: 'success',
    label: '完了',
    description: '一連の作業が終わったとき',
    icon: CircleCheck,
    iconClass: 'text-success',
  },
  {
    kind: 'error',
    label: 'エラー',
    description: 'API エラーなどで作業が止まったとき',
    icon: CircleX,
    iconClass: 'text-error',
  },
  {
    kind: 'question',
    label: '質問・確認待ち',
    description: 'エージェントが質問してきたとき・実行の許可を求めたとき',
    icon: MessageCircleQuestion,
    iconClass: 'text-info',
  },
];

const PERMISSION_BADGE: Record<NotifyPermission, { label: string; className: string }> = {
  granted: { label: '許可済み', className: 'bg-success/10 text-success' },
  default: { label: '未許可', className: 'bg-muted text-muted-foreground' },
  denied: { label: 'ブロック中', className: 'bg-warning/10 text-warning' },
  unsupported: { label: '非対応', className: 'bg-muted text-muted-foreground' },
};

/** 完了・エラー・応答待ちのデスクトップ通知（ブラウザごとの設定） */
export function NotificationSection() {
  const settings = useNotificationSettings();
  const permission = useNotificationPermission();
  const switchLabelId = useId();

  if (permission === null) return null;

  const active = settings.enabled && permission === 'granted';
  const unavailable = permission === 'denied' || permission === 'unsupported';

  // トグルを ON にする操作は有効にする意図が明確なので、案内を挟まずブラウザの確認を出す
  const handleToggle = async (checked: boolean) => {
    if (!checked) {
      updateNotificationSettings((s) => ({ ...s, enabled: false }));
      return;
    }
    const result = permission === 'granted' ? permission : await getNotifier().requestPermission();
    if (result !== 'granted') return;
    updateNotificationSettings((s) => ({ ...s, enabled: true, onboarded: true }));
    toaster.create({ type: 'success', title: '通知を有効にしました' });
  };

  const toggleKind = (kind: AgentNotifyKind, checked: boolean) => {
    updateNotificationSettings((s) => ({ ...s, kinds: { ...s.kinds, [kind]: checked } }));
  };

  const badge = PERMISSION_BADGE[permission];

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">Notifications</h2>
        <Badge className={badge.className}>{badge.label}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        AI
        エージェントの作業が完了したとき、エラーで止まったとき、質問してきたときにデスクトップ通知を送ります（Orgs
        は対象外）。 クリックするとそのタスク・Space
        を開きます（サイドバーから外したタスクは通知しません）。設定はすべてのエージェントに共通で、このブラウザだけに保存されます。
      </p>

      <div className="flex items-center justify-between gap-4 rounded-md bg-muted/50 p-3">
        <span id={switchLabelId} className="text-sm font-medium text-foreground">
          通知を有効にする
        </span>
        <Switch
          checked={active}
          disabled={unavailable}
          onCheckedChange={(checked) => void handleToggle(checked)}
          aria-labelledby={switchLabelId}
        />
      </div>

      <div
        role="group"
        aria-label="通知する種類"
        className={cn(
          'divide-y divide-border rounded-md border border-border',
          !active && 'opacity-55'
        )}
      >
        {KINDS.map(({ kind, label, description, icon: Icon, iconClass }) => (
          <KindRow
            key={kind}
            label={label}
            description={description}
            icon={<Icon className={cn('size-4 shrink-0', iconClass)} />}
            checked={active && settings.kinds[kind]}
            disabled={!active}
            onCheckedChange={(checked) => toggleKind(kind, checked)}
          />
        ))}
      </div>

      {permission === 'denied' && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground"
        >
          <Lock className="mt-0.5 size-4 shrink-0 text-warning" />
          <p>
            <span className="font-medium">ブラウザで通知がブロックされています。</span>
            アドレスバー左のアイコン → サイトの設定 → 「通知」を「許可」に変更すると有効にできます。
          </p>
        </div>
      )}

      {permission === 'unsupported' && (
        <div
          role="note"
          className="flex gap-2 rounded-md bg-muted p-3 text-sm text-muted-foreground"
        >
          <Info className="mt-0.5 size-4 shrink-0" />
          <p>
            この環境では通知を使えません。LAN の IP アドレスなどで開いている場合は、
            <code className="font-mono">http://localhost</code> で開き直してください。
          </p>
        </div>
      )}

      {active && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => getNotifier().notify(TEST_NOTIFICATION)}>
            <Send />
            テスト通知を送る
          </Button>
          <span className="text-sm text-muted-foreground">
            届かない場合は OS の通知設定（集中モードなど）を確認してください
          </span>
        </div>
      )}
    </div>
  );
}

function KindRow({
  label,
  description,
  icon,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string;
  description: string;
  icon: ReactNode;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={labelId} className="text-sm font-medium text-foreground">
          {label}
        </span>
        <span className="text-sm text-muted-foreground">{description}</span>
      </span>
      <Switch
        size="sm"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-labelledby={labelId}
      />
    </div>
  );
}
