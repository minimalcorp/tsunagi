import type { ReactNode } from 'react';
import { apiUrl } from '@/lib/api-url';

/** 設定画面の各欄で共通に使う小物 */

/** tsunagi API を呼び、`{ data }` を返す。失敗時は `{ error }` のメッセージで例外にする */
export async function requestData<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), init);
  const body = (await res.json().catch(() => null)) as { data?: T; error?: string } | null;
  if (!res.ok || body?.data === undefined) {
    throw new Error(body?.error || `HTTPエラー: ${res.status}`);
  }
  return body.data;
}

export function putJson<T>(path: string, value: unknown): Promise<T> {
  return requestData<T>(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** ラベル付きの項目 */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
      {hint && <p className="mt-1 text-[0.65rem] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-muted px-1">{children}</code>;
}
