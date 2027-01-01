'use client';

import { createPortal } from 'react-dom';
import { ExternalLink, Maximize, RefreshCw, Scan } from 'lucide-react';
import type { Tab } from '@minimalcorp/tsunagi-shared';
import { Button, buttonVariants } from '@/components/ui/button';
import { MarkdownTabView } from '@/components/markdown-viewer/MarkdownTabView';
import { CopyPathButton } from '@/components/markdown-viewer/ViewerParts';
import { shortenHome, type MarkdownOutline } from '@/components/markdown-viewer/markdown-utils';
import { cn } from '@/lib/utils';
import { FILE_KIND_META, fileKindOf, standaloneHref } from './file-kinds';
import { MediaViewer, type MediaViewerContext } from './MediaViewer';
import { formatBytes } from './useFileStat';

interface FileTabViewProps {
  tab: Tab;
  isActive: boolean;
  /** Space の詳細の共通ツールバー（アクティブなタブが内容を描画する先） */
  toolbarContainer: HTMLDivElement | null;
  /** 相対リンクで別のファイルを開く（タブの表示ファイルを差し替える） */
  onNavigate: (tabId: string, filePath: string) => void;
  /** タブラベルの進捗表示用（Markdown のみ） */
  onOutlineChange?: (tabId: string, outline: MarkdownOutline | null) => void;
}

/** Space の詳細の File Viewer タブ（PTY を持たない）。拡張子で viewer を出し分ける */
export function FileTabView(props: FileTabViewProps) {
  const { tab, isActive, toolbarContainer } = props;
  const filePath = tab.filePath;
  const kind = filePath ? fileKindOf(filePath) : null;
  if (!filePath || !kind) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {filePath ? `開けないファイルです: ${filePath}` : 'ファイルが指定されていません'}
      </div>
    );
  }

  if (kind === 'markdown') return <MarkdownTabView {...props} />;

  return (
    <MediaViewer
      key={filePath}
      filePath={filePath}
      renderHeader={(context) =>
        isActive &&
        toolbarContainer &&
        createPortal(<MediaToolbar filePath={filePath} context={context} />, toolbarContainer)
      }
    />
  );
}

function MediaToolbar({ filePath, context }: { filePath: string; context: MediaViewerContext }) {
  const shownPath = context.stat?.path ?? filePath;
  const kind = context.stat?.kind ?? fileKindOf(filePath) ?? 'image';
  const { icon: KindIcon } = FILE_KIND_META[kind];
  const details = [
    context.dimensions && `${context.dimensions.width}×${context.dimensions.height}`,
    context.stat && formatBytes(context.stat.size),
  ].filter(Boolean);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <KindIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={shownPath}>
        {shortenHome(shownPath)}
      </span>
      <CopyPathButton path={shownPath} />
      <div className="flex-1" />
      {details.length > 0 && (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {details.join(' · ')}
        </span>
      )}
      {kind === 'image' && (
        <Button
          variant="ghost"
          size="icon-lg"
          className="text-muted-foreground active:scale-95"
          aria-label={context.fit === 'fit' ? '原寸表示' : '全体表示'}
          title={context.fit === 'fit' ? '原寸表示' : '全体表示'}
          onClick={() => context.setFit(context.fit === 'fit' ? 'actual' : 'fit')}
        >
          {context.fit === 'fit' ? <Scan /> : <Maximize />}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-lg"
        className="text-muted-foreground active:scale-95"
        aria-label="再読み込み"
        title="再読み込み"
        onClick={context.reload}
      >
        <RefreshCw />
      </Button>
      <a
        href={standaloneHref(shownPath)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="単体で開く"
        title="単体で開く"
        className={cn(
          buttonVariants({ variant: 'ghost', size: 'icon-lg' }),
          'text-muted-foreground active:scale-95'
        )}
      >
        <ExternalLink />
      </a>
    </div>
  );
}
