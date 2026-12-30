'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Circle, ExternalLink, Play } from 'lucide-react';
import type { SetupStatus } from '@minimalcorp/tsunagi-shared';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { SectionSwitch } from '@/components/SectionSwitch';
import { errorMessage, requestData } from '@/components/settings/settings-ui';
import { TerminalView } from '@/components/TerminalView';
import { Button } from '@/components/ui/button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { apiUrl } from '@/lib/api-url';
import { skipSetup } from '@/lib/setup-skip';
import { cn } from '@/lib/utils';

interface Step {
  id: 'claude' | 'claude-login' | 'github';
  title: string;
  done: boolean;
  /** 一覧に出す今の状態 */
  state: string;
  description: string;
  /** 端末で行う操作（routes/setup.ts の ACTIONS） */
  action?: { id: string; label: string };
  link?: { href: string; label: string };
}

function buildSteps({ claude, github }: SetupStatus): Step[] {
  return [
    {
      id: 'claude',
      title: 'Claude Code',
      done: claude.installed && claude.supported,
      state: claude.version ?? '未導入',
      description: claude.installed
        ? `${claude.minVersion} 以上に更新します。`
        : '公式のインストーラーを実行します。',
      action: claude.installed
        ? { id: 'claude-update', label: '更新する' }
        : { id: 'claude-install', label: 'インストールする' },
    },
    {
      id: 'claude-login',
      title: 'Claude にログイン',
      done: claude.loggedIn,
      state: claude.loggedIn ? (claude.account ?? 'ログイン済み') : '未ログイン',
      description:
        'ブラウザで認証します。開かない場合は表示された URL を開き、出てきたコードを端末に貼り付けます。',
      action: { id: 'claude-login', label: 'ログインする' },
    },
    {
      id: 'github',
      title: 'GitHub にログイン',
      done: github.loggedIn,
      state: github.loggedIn ? (github.account ?? 'ログイン済み') : '未ログイン',
      description: github.installed
        ? 'repo の一覧と clone に使います。端末で Enter を押して進め、出たコードを https://github.com/login/device で入力します。'
        : 'GitHub CLI (gh) を入れます。',
      ...(github.installed
        ? { action: { id: 'gh-login', label: 'ログインする' } }
        : github.installable
          ? { action: { id: 'gh-install', label: 'インストールする' } }
          : { link: { href: 'https://cli.github.com', label: '入れ方を見る' } }),
    },
  ];
}

/** 操作を 1 つ実行する端末。成功すると端末が終わる（onExit） */
function SetupTerminal({ action, onExit }: { action: string; onExit: () => void }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let id: string | null = null;
    let cancelled = false;
    const close = (target: string) =>
      void fetch(apiUrl(`/api/agent-profiles/login/${target}`), { method: 'DELETE' });
    requestData<{ sessionId: string }>(`/api/setup/terminal/${action}`, { method: 'POST' })
      .then((data) => {
        id = data.sessionId;
        if (cancelled) close(id);
        else setSessionId(id);
      })
      .catch((err: unknown) => setError(errorMessage(err)));
    return () => {
      cancelled = true;
      if (id) close(id);
    };
  }, [action]);

  if (error) return <p className="p-4 text-sm text-destructive">{error}</p>;
  if (!sessionId) return <LoadingSpinner size="sm" />;
  return (
    <TerminalView
      tabId={sessionId}
      isActive
      onStatusChange={(_tabId, status) => {
        if (status === 'exited') onExit();
      }}
    />
  );
}

/** 初回の準備。済んだ項目は飛ばし、足りないものだけを順に行う */
export default function SetupPage() {
  useDocumentTitle('準備');
  const router = useRouter();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      requestData<SetupStatus>('/api/setup/status')
        .then((data) => {
          setStatus(data);
          setError(null);
        })
        .catch((err: unknown) => setError(errorMessage(err))),
    []
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleExit = useCallback(() => {
    void reload().then(() => setActiveAction(null));
  }, [reload]);

  const leave = () => {
    skipSetup();
    router.push('/orgs');
  };

  const steps = status ? buildSteps(status) : [];
  const current = steps.find((step) => !step.done);

  return (
    <div className="h-screen flex flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
        <SectionSwitch current="orgs" />
        <h1 className="text-sm font-semibold text-foreground">準備</h1>
      </header>
      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          <p className="text-sm text-destructive">{error}</p>
          <Button onClick={() => void reload()}>もう一度確認する</Button>
        </div>
      ) : !status ? (
        <div className="flex flex-1 items-center justify-center">
          <LoadingSpinner size="sm" />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <ol className="shrink-0 space-y-0.5 border-b border-border p-2 md:w-72 md:border-b-0 md:border-r">
            {steps.map((step) => (
              <li
                key={step.id}
                aria-current={step === current ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-3 rounded-md px-2 py-2',
                  step === current && 'bg-accent'
                )}
              >
                {step.done ? (
                  <Check className="size-4 shrink-0 text-success" aria-label="済み" />
                ) : (
                  <Circle className="size-4 shrink-0 text-muted-foreground" aria-label="未完了" />
                )}
                <span className="min-w-0">
                  <span className="block text-sm text-foreground">{step.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{step.state}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 p-6">
            {!current ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-4">
                <p className="font-medium text-foreground">準備ができました</p>
                <Button size="lg" onClick={() => router.push('/orgs')}>
                  Orgs を開く
                </Button>
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-foreground">{current.title}</h2>
                  <p className="text-sm text-muted-foreground">{current.description}</p>
                </div>
                {activeAction && (
                  <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
                    <SetupTerminal key={activeAction} action={activeAction} onExit={handleExit} />
                  </div>
                )}
                <div className="flex items-center gap-2">
                  {activeAction ? (
                    <Button variant="outline" size="lg" onClick={handleExit}>
                      閉じて確認する
                    </Button>
                  ) : current.action ? (
                    <Button size="lg" onClick={() => setActiveAction(current.action!.id)}>
                      <Play />
                      {current.action.label}
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="lg"
                        onClick={() =>
                          window.open(current.link?.href, '_blank', 'noopener,noreferrer')
                        }
                      >
                        <ExternalLink />
                        {current.link?.label}
                      </Button>
                      <Button variant="outline" size="lg" onClick={() => void reload()}>
                        もう一度確認する
                      </Button>
                    </>
                  )}
                  <Button variant="ghost" size="lg" className="ml-auto" onClick={leave}>
                    後で
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
