'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { SpaceSettings } from '@minimalcorp/tsunagi-shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { toaster } from '@/lib/toaster';
import { errorMessage, putJson, requestData } from './settings-ui';

const API_PATH = '/api/settings/spaces';

/** Space 削除時に確認するか（削除確認の「次回から確認しない」を元に戻す） */
export function SpaceSection() {
  const [settings, setSettings] = useState<SpaceSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    requestData<SpaceSettings>(API_PATH)
      .then(setSettings)
      .catch((error: unknown) => console.error('Failed to fetch Space settings:', error));
  }, []);

  const save = useCallback(async (next: SpaceSettings) => {
    setSaving(true);
    try {
      setSettings(await putJson<SpaceSettings>(API_PATH, next));
    } catch (error) {
      toaster.create({
        type: 'error',
        title: 'Space の設定を保存できませんでした',
        description: errorMessage(error),
      });
    } finally {
      setSaving(false);
    }
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Spaces</CardTitle>
        <CardDescription>
          Space を削除してもディレクトリは残ります。OFF
          にすると、スワイプ・メニューから確認なしで削除します。
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!settings ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            読み込み中...
          </span>
        ) : (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.confirmDelete}
              disabled={saving}
              onChange={(e) => void save({ confirmDelete: e.target.checked })}
              className="size-4 accent-primary"
            />
            Space 削除時に確認する
          </label>
        )}
      </CardContent>
    </Card>
  );
}
