'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { AlertTriangle, CircleCheck, CircleX, FolderOpen, Loader2, Lock } from 'lucide-react';
import type { CloneToHubResult, RepoCandidate, RepoCandidates } from '@minimalcorp/tsunagi-shared';
import { TRUST_DESCRIPTION } from '@/components/org/TrustReposButton';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { errorMessage, requestData } from '@/components/settings/settings-ui';
import { shortenPath } from '@/components/space/space-ui';
import { OwnerAvatar } from '@/components/task-detail/OwnerAvatar';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** 同時に clone する数 */
const CONCURRENCY = 3;

type CloneState = { status: 'cloning' } | { status: 'done' } | { status: 'failed'; error: string };

const keyOf = ({ owner, repo }: Pick<RepoCandidate, 'owner' | 'repo'>) => `${owner}/${repo}`;

function cloneRepo(
  body: ({ owner: string; repo: string } | { url: string }) & { trust: boolean }
): Promise<CloneToHubResult> {
  return requestData<CloneToHubResult>('/api/orgs/repos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** 信頼すると repo の設定が動くため、選んだときだけ信頼する */
function TrustOption({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 text-xs text-muted-foreground">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 shrink-0 accent-primary"
      />
      <span>
        <span className="text-foreground">追加する repo を Claude Code で信頼する</span>
        <br />
        {TRUST_DESCRIPTION}
      </span>
    </label>
  );
}

function RepoRow({
  candidate,
  checked,
  state,
  disabled,
  onToggle,
}: {
  candidate: RepoCandidate;
  checked: boolean;
  state?: CloneState;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <li>
      <label
        className={cn(
          'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent',
          checked && 'bg-accent'
        )}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          className="size-4 shrink-0 accent-primary"
        />
        <span className="min-w-0 truncate text-foreground">{candidate.repo}</span>
        {candidate.private && (
          <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Private" />
        )}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {state?.status === 'cloning' ? (
            <Loader2 className="size-4 animate-spin" aria-label="clone 中" />
          ) : state?.status === 'done' ? (
            <CircleCheck className="size-4 text-success" aria-label="追加しました" />
          ) : state?.status === 'failed' ? (
            <CircleX className="size-4 text-destructive" aria-label="失敗しました" />
          ) : candidate.cloned ? (
            '追加済み'
          ) : candidate.registered ? (
            'Tasks で使用中'
          ) : null}
        </span>
      </label>
      {state?.status === 'failed' && (
        <p className="whitespace-pre-wrap break-words px-3 pb-2 pl-10 text-xs text-destructive">
          {state.error}
        </p>
      )}
    </li>
  );
}

/**
 * 会社（GitHub の owner）を選び、使う repo を `<hub>/<会社>/` に clone する。
 * 追加済みの会社に repo を足すときも同じ画面を使う
 */
export function AddOrgDialog({
  initialOrg,
  hubRoot,
  onClose,
  onAdded,
}: {
  initialOrg?: string;
  hubRoot: string;
  onClose: () => void;
  onAdded: (org: string) => void;
}) {
  const [data, setData] = useState<RepoCandidates | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedOrg, setSelectedOrg] = useState<string | undefined>(initialOrg);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [states, setStates] = useState<Readonly<Record<string, CloneState>>>({});
  const [search, setSearch] = useState('');
  const [trust, setTrust] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isUrlMode, setIsUrlMode] = useState(false);
  const [url, setUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    requestData<RepoCandidates>('/api/orgs/candidates')
      .then((result) => {
        if (cancelled) return;
        setData(result);
        // Tasks で使っている repo は、そのまま使えるよう最初から選んでおく
        setChecked(
          new Set(result.candidates.filter((c) => c.registered && !c.cloned).map((c) => keyOf(c)))
        );
        if (result.candidates.length === 0) setIsUrlMode(true);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const byOrg = useMemo(() => {
    const groups = new Map<string, RepoCandidate[]>();
    for (const candidate of data?.candidates ?? []) {
      groups.set(candidate.owner, [...(groups.get(candidate.owner) ?? []), candidate]);
    }
    return groups;
  }, [data]);
  const orgNames = [...byOrg.keys()];
  const org = selectedOrg && byOrg.has(selectedOrg) ? selectedOrg : orgNames[0];
  const repos = (org && byOrg.get(org)) || [];
  const keyword = search.trim().toLowerCase();
  const visible = keyword ? repos.filter((r) => r.repo.toLowerCase().includes(keyword)) : repos;
  const targets = repos.filter((r) => checked.has(keyOf(r)) && states[keyOf(r)]?.status !== 'done');
  const hasFailure = targets.some((r) => states[keyOf(r)]?.status === 'failed');
  const hasDone = repos.some((r) => states[keyOf(r)]?.status === 'done');

  const toggle = (key: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  // 1 つ失敗しても残りは続ける。失敗したものだけが残り、もう一度押すとそれだけをやり直す
  const handleClone = async () => {
    if (!org) return;
    setIsRunning(true);
    const queue = [...targets];
    let failed = false;
    const worker = async () => {
      for (let target = queue.shift(); target; target = queue.shift()) {
        const key = keyOf(target);
        const setState = (state: CloneState) => setStates((prev) => ({ ...prev, [key]: state }));
        setState({ status: 'cloning' });
        try {
          await cloneRepo({ owner: target.owner, repo: target.repo, trust });
          setState({ status: 'done' });
        } catch (error) {
          failed = true;
          setState({ status: 'failed', error: errorMessage(error) });
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    setIsRunning(false);
    if (!failed) onAdded(org);
  };

  const handleUrlSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setIsRunning(true);
    setUrlError(null);
    try {
      const result = await cloneRepo({ url, trust });
      onAdded(result.owner);
    } catch (error) {
      setUrlError(errorMessage(error));
      setIsRunning(false);
    }
  };

  const githubNotice = data?.githubError && (
    <div className="flex items-start gap-2 rounded-md border border-border bg-muted p-3 text-xs text-muted-foreground">
      <AlertTriangle className="size-4 shrink-0 text-warning" />
      <span className="min-w-0 break-words">
        GitHub から repo の一覧を取れませんでした。
        <Link href="/setup" className="text-primary hover:underline">
          GitHub にログイン
        </Link>
        するか、URL で追加してください。
      </span>
    </div>
  );

  const location = (name: string) => (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      <FolderOpen className="size-4 shrink-0" />
      <span className="truncate font-mono">{shortenPath(`${hubRoot}/${name}/`)}</span>
    </p>
  );

  return (
    <Dialog
      open
      // clone 中に閉じると、結果が分からなくなる
      onOpenChange={({ open }) => {
        if (!open && !isRunning) onClose();
      }}
      title="会社を追加"
      maxWidth="4xl"
    >
      {loadError ? (
        <p className="text-sm text-destructive">{loadError}</p>
      ) : !data ? (
        <div className="flex h-72 items-center justify-center">
          <LoadingSpinner size="sm" message="GitHub の repo を取得しています" />
        </div>
      ) : isUrlMode ? (
        <form onSubmit={(e) => void handleUrlSubmit(e)} className="space-y-4">
          {githubNotice}
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/owner/repo"
            aria-label="repo の URL"
            disabled={isRunning}
            autoFocus
          />
          {location('<会社>')}
          <TrustOption checked={trust} disabled={isRunning} onChange={setTrust} />
          {urlError && (
            <p className="whitespace-pre-wrap break-words text-xs text-destructive">{urlError}</p>
          )}
          <div className="flex justify-end gap-2">
            {orgNames.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="lg"
                className="mr-auto"
                disabled={isRunning}
                onClick={() => setIsUrlMode(false)}
              >
                一覧から選ぶ
              </Button>
            )}
            <Button type="submit" size="lg" disabled={isRunning || !url.trim()}>
              {isRunning && <Loader2 className="animate-spin" />}
              clone する
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {githubNotice}
          <div className="flex h-80 flex-col gap-3 sm:flex-row">
            <ul className="max-h-24 shrink-0 space-y-0.5 overflow-y-auto sm:max-h-none sm:w-48">
              {orgNames.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => setSelectedOrg(name)}
                    aria-current={name === org ? 'true' : undefined}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent',
                      name === org && 'bg-accent'
                    )}
                  >
                    <OwnerAvatar owner={name} />
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {byOrg.get(name)?.length}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="repo を探す"
                aria-label="repo を探す"
                className="shrink-0"
              />
              <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
                {visible.map((candidate) => {
                  const key = keyOf(candidate);
                  return (
                    <RepoRow
                      key={key}
                      candidate={candidate}
                      checked={candidate.cloned || checked.has(key)}
                      state={states[key]}
                      disabled={isRunning || candidate.cloned || states[key]?.status === 'done'}
                      onToggle={() => toggle(key)}
                    />
                  );
                })}
              </ul>
            </div>
          </div>
          {org && location(org)}
          <TrustOption checked={trust} disabled={isRunning} onChange={setTrust} />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="lg"
              className="mr-auto"
              disabled={isRunning}
              onClick={() => setIsUrlMode(true)}
            >
              URL で追加
            </Button>
            {hasFailure && hasDone && org && (
              <Button variant="outline" size="lg" disabled={isRunning} onClick={() => onAdded(org)}>
                会社を開く
              </Button>
            )}
            <Button
              size="lg"
              disabled={isRunning || targets.length === 0}
              onClick={() => void handleClone()}
            >
              {isRunning && <Loader2 className="animate-spin" />}
              {hasFailure && !isRunning
                ? `${targets.length} 件をやり直す`
                : `${targets.length} 件を追加`}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
