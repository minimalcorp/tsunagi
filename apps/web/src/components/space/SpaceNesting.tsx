'use client';

import { Fragment, useMemo } from 'react';
import Link from 'next/link';
import { ChevronDown, FolderTree } from 'lucide-react';
import type { Space } from '@minimalcorp/tsunagi-shared';
import { cn } from '@/lib/utils';
import { descendantTree, relativeFrom, type SpaceTreeNode } from '@/lib/space-nesting';
import { STATUS_STYLES } from '@/components/planner/TaskCard';
import { AGENT_STATE, IDLE_STATE, agentState } from '@/components/task-detail/ActiveTasksSidebar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** ホームディレクトリの推定（shortenPath と同じ規則） */
const HOME_PATTERN = /^(\/home\/[^/]+|\/Users\/[^/]+|\/root)(?=\/|$)/;

/** パスを表示用の区切り（~ / work / lp-site）に分け、それぞれの絶対パスを持たせる */
function pathSegments(path: string): { label: string; path: string }[] {
  const home = path.match(HOME_PATTERN)?.[1];
  const rest = home ? path.slice(home.length) : path;
  const segments: { label: string; path: string }[] = home ? [{ label: '~', path: home }] : [];
  let current = home ?? '';
  for (const name of rest.split('/').filter(Boolean)) {
    current = `${current}/${name}`;
    segments.push({ label: name, path: current });
  }
  return segments;
}

/**
 * Space のパス（パンくず）。親の Space になっているディレクトリはその Space へのリンクにする
 */
export function SpacePathBreadcrumb({ space, spaces }: { space: Space; spaces: Space[] }) {
  const byPath = useMemo(
    () => new Map(spaces.filter((s) => s.id !== space.id).map((s) => [s.path, s])),
    [spaces, space.id]
  );
  const segments = pathSegments(space.path);
  const startsAtRoot = segments[0]?.label !== '~';

  return (
    <span className="flex min-w-0 items-center truncate" title={space.path}>
      {startsAtRoot && <span>/</span>}
      {segments.map((segment, i) => {
        const parent = i < segments.length - 1 ? byPath.get(segment.path) : undefined;
        return (
          <Fragment key={segment.path}>
            {i > 0 && <span>/</span>}
            {parent ? (
              <Link
                href={`/spaces/${parent.id}`}
                title={parent.title}
                className="text-primary hover:underline"
              >
                {segment.label}
              </Link>
            ) : (
              <span className={cn(i === segments.length - 1 && 'text-foreground')}>
                {segment.label}
              </span>
            )}
          </Fragment>
        );
      })}
    </span>
  );
}

function ChildRow({
  node,
  basePath,
  depth,
}: {
  node: SpaceTreeNode<Space>;
  basePath: string;
  depth: number;
}) {
  const { space } = node;
  const agent = agentState(space.tabs);
  const { icon: Icon, className, label } = agent ? AGENT_STATE[agent] : IDLE_STATE;
  return (
    <>
      <li>
        <Link
          href={`/spaces/${space.id}`}
          className="flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-accent"
          style={{ paddingLeft: `${0.5 + depth * 1.125}rem` }}
        >
          <span role="img" aria-label={label} title={label} className="shrink-0">
            <Icon className={cn('size-3.5', className)} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-foreground">{space.title}</span>
            <span className="block truncate font-mono text-[0.65rem] text-muted-foreground">
              {relativeFrom(basePath, space.path)}
            </span>
          </span>
          <span
            className={cn(
              'shrink-0 rounded px-1.5 py-0.5 text-[0.65rem]',
              STATUS_STYLES[space.status]
            )}
          >
            {space.status}
          </span>
        </Link>
      </li>
      {node.children.map((child) => (
        <ChildRow key={child.space.id} node={child} basePath={basePath} depth={depth + 1} />
      ))}
    </>
  );
}

/** この Space の中にある Space（直下の子の件数ボタン + 一覧。孫は字下げ）。子が無ければ出さない */
export function ChildSpacesButton({ space, spaces }: { space: Space; spaces: Space[] }) {
  const tree = useMemo(() => descendantTree(space.path, spaces), [space.path, spaces]);
  if (tree.length === 0) return null;

  return (
    <Popover>
      <PopoverTrigger
        className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-muted px-1.5 font-sans text-[0.65rem] text-foreground transition-colors hover:bg-accent outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        title="Spaces inside this Space"
      >
        <FolderTree className="size-3" />子 {tree.length}
        <ChevronDown className="size-3" />
      </PopoverTrigger>
      <PopoverContent align="center" className="w-80 gap-1 p-1.5">
        <p className="px-2 pt-1 text-[0.65rem] font-medium text-muted-foreground">
          この Space の中の Space
        </p>
        <ul className="max-h-80 space-y-0.5 overflow-y-auto">
          {tree.map((node) => (
            <ChildRow key={node.space.id} node={node} basePath={space.path} depth={0} />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
