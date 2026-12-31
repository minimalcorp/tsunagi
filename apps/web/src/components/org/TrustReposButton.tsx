'use client';

import { useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import type { OrgsState, OrgSummary } from '@minimalcorp/tsunagi-shared';
import { errorMessage, requestData } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { setOrgsState } from '@/hooks/useOrgs';

export const TRUST_DESCRIPTION =
  '信頼しない repo では Claude のセッションを始められません。信頼すると、repo 内の hooks や権限の設定が有効になります。';

/** 信頼していない repo をまとめて信頼する。すべて信頼済みなら何も出さない */
export function TrustReposButton({ org }: { org: OrgSummary }) {
  const [isOpen, setIsOpen] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const untrusted = org.repos.filter((repo) => !repo.trusted);
  const targets = untrusted.filter(({ name }) => !excluded.has(name));
  if (untrusted.length === 0) return null;

  const toggle = (name: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  const handleTrust = async () => {
    setIsSaving(true);
    setError(null);
    try {
      const state = await requestData<OrgsState>(
        `/api/orgs/${encodeURIComponent(org.name)}/trust`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repos: targets.map(({ name }) => name) }),
        }
      );
      setOrgsState(state);
      setIsOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="lg"
        onClick={() => {
          setExcluded(new Set());
          setError(null);
          setIsOpen(true);
        }}
        title="信頼していない repo"
      >
        <ShieldAlert className="text-warning" />
        未信頼 {untrusted.length}
      </Button>
      <Dialog
        open={isOpen}
        onOpenChange={({ open }) => {
          if (!isSaving) setIsOpen(open);
        }}
        title="repo を信頼"
        maxWidth="md"
      >
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">{TRUST_DESCRIPTION}</p>
          <ul className="max-h-80 space-y-0.5 overflow-y-auto">
            {untrusted.map(({ name }) => (
              <li key={name}>
                <label className="flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent">
                  <input
                    type="checkbox"
                    checked={!excluded.has(name)}
                    disabled={isSaving}
                    onChange={() => toggle(name)}
                    className="size-4 shrink-0 accent-primary"
                  />
                  <span className="min-w-0 truncate text-foreground">{name}</span>
                </label>
              </li>
            ))}
          </ul>
          {error && <p className="break-words text-xs text-destructive">{error}</p>}
          <div className="flex justify-end">
            <Button
              size="lg"
              disabled={isSaving || targets.length === 0}
              onClick={() => void handleTrust()}
            >
              {isSaving && <Loader2 className="animate-spin" />}
              {targets.length} 件を信頼する
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
