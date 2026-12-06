'use client';

import { CircleCheck, ExternalLink } from 'lucide-react';
import type { AgentAvailability } from '@minimalcorp/tsunagi-shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { OpenCodeIcon } from '@/components/icons/BrandIcons';
import { CliNotice } from './AgentProfileSection';
import { Code } from './settings-ui';

const INSTALL_URL = 'https://opencode.ai/docs/';
const DOCS_URL = 'https://minimalcorp.github.io/tsunagi/ja/features/opencode/';

/**
 * OpenCode（ローカルLLM）の導入状況と準備の案内。
 * 推論サーバー（Ollama / LM Studio）の起動とモデルの取得はユーザーが行い、モデルは OpenCode の
 * /models で選ぶため、tsunagi 側の設定項目はない
 */
export function OpenCodeSection({ availability }: { availability?: AgentAvailability }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <OpenCodeIcon className="size-4" />
          OpenCode（ローカルLLM）
        </CardTitle>
        <CardDescription>
          Ollama / LM Studio のモデルで OpenCode を動かします。推論サーバーの起動とモデルの取得は
          ご自身で行い、モデルは OpenCode の <Code>/models</Code> で選びます。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {availability?.supported ? (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <CircleCheck className="size-4 shrink-0 text-success" />
            OpenCode {availability.version}
          </p>
        ) : (
          <CliNotice cliLabel="OpenCode" installUrl={INSTALL_URL} availability={availability} />
        )}
        <a
          href={DOCS_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-primary hover:underline"
        >
          準備の手順
          <ExternalLink className="size-3" />
        </a>
      </CardContent>
    </Card>
  );
}
