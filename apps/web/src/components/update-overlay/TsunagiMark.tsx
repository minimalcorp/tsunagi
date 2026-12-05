'use client';

import { useId, type AnimationEventHandler } from 'react';
import { cn } from '@/lib/utils';
import {
  BEHIND_GLIMPSE,
  HEAD_END,
  HEAD_START,
  LENGTH_BEHIND,
  LENGTH_BLUE,
  LENGTH_PURPLE,
  PASS_DASH,
  PASS_GAP,
  RIBBON_BLUE,
  RIBBON_PURPLE,
  ROUTE_BEHIND,
  ROUTE_BLUE,
  ROUTE_PURPLE,
  VIEW_BOX,
} from './tsunagi-mark-geometry';
import styles from './tsunagi-mark.module.css';

/** 描かれている区間より長い隙間（dash を繰り返させない） */
const NO_REPEAT = 9999;

const DASH = {
  // 進捗: 各区間 1 本の dash を、始点から進捗の位置までずらして見せる
  progress: {
    purple: `${LENGTH_PURPLE} ${NO_REPEAT}`,
    behind: `${BEHIND_GLIMPSE} ${NO_REPEAT}`,
    blue: `${LENGTH_BLUE} ${NO_REPEAT}`,
  },
  // 完了: 経路全体で「描かれた 1 本 + 間隔」を繰り返す。裏側は両端の近くだけ光らせる
  pass: {
    purple: `${PASS_DASH} ${PASS_GAP}`,
    behind: `${BEHIND_GLIMPSE} ${PASS_DASH - BEHIND_GLIMPSE * 2} ${BEHIND_GLIMPSE} ${PASS_GAP}`,
    blue: `${PASS_DASH} ${PASS_GAP}`,
  },
} as const;

interface TsunagiMarkProps {
  /**
   * progress: 祖先の `--tsunagi-progress`（0〜1）まで描く
   * pass: 全体を描いた状態から 1 周する完了アニメーション（終わると onAnimationEnd）
   */
  mode: 'progress' | 'pass';
  className?: string;
  onAnimationEnd?: AnimationEventHandler<SVGSVGElement>;
}

/** tsunagi のロゴを、紫の矢印から青の矢印へ描いていくアニメーション */
export function TsunagiMark({ mode, className, onAnimationEnd }: TsunagiMarkProps) {
  // url(#id) で参照するため、useId の記号を取り除く
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradient = `url(#${id}-gradient)`;
  const dash = DASH[mode];

  return (
    <svg
      viewBox={VIEW_BOX}
      fill="none"
      aria-hidden="true"
      className={cn(styles[mode], className)}
      onAnimationEnd={onAnimationEnd}
    >
      <defs>
        <linearGradient
          id={`${id}-gradient`}
          gradientUnits="userSpaceOnUse"
          x1="128"
          y1="246"
          x2="897"
          y2="742"
        >
          <stop offset="0" stopColor="#5ab0ff" />
          <stop offset="0.42" stopColor="#6b5cf0" />
          <stop offset="0.72" stopColor="#a855f7" />
          <stop offset="1" stopColor="#e05fc8" />
        </linearGradient>
        <clipPath id={`${id}-purple`}>
          <path d={RIBBON_PURPLE} />
        </clipPath>
        <clipPath id={`${id}-blue`}>
          <path d={RIBBON_BLUE} />
        </clipPath>
        {/* 裏側の区間は帯に隠し、隙間でだけ見せる */}
        <mask id={`${id}-behind`} maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
          <rect width="1024" height="1024" fill="#fff" />
          <path d={RIBBON_PURPLE} fill="#000" />
          <path d={RIBBON_BLUE} fill="#000" />
        </mask>
      </defs>

      {/* 描かれていない部分のロゴ */}
      <path d={RIBBON_PURPLE} fill={gradient} opacity={0.16} />
      <path d={RIBBON_BLUE} fill={gradient} opacity={0.16} />

      <path
        className={styles.behind}
        d={ROUTE_BEHIND}
        mask={`url(#${id}-behind)`}
        pathLength={LENGTH_BEHIND}
        strokeDasharray={dash.behind}
        stroke={gradient}
        strokeWidth={54}
        strokeLinecap="round"
        opacity={0.45}
      />
      <g clipPath={`url(#${id}-purple)`}>
        <path className={styles.headStart} d={HEAD_START} stroke={gradient} strokeWidth={120} />
        <path
          className={styles.purple}
          d={ROUTE_PURPLE}
          pathLength={LENGTH_PURPLE}
          strokeDasharray={dash.purple}
          stroke={gradient}
          strokeWidth={130}
          strokeLinejoin="round"
        />
      </g>
      <g clipPath={`url(#${id}-blue)`}>
        <path
          className={styles.blue}
          d={ROUTE_BLUE}
          pathLength={LENGTH_BLUE}
          strokeDasharray={dash.blue}
          stroke={gradient}
          strokeWidth={130}
          strokeLinejoin="round"
        />
        <path className={styles.headEnd} d={HEAD_END} stroke={gradient} strokeWidth={90} />
      </g>
    </svg>
  );
}
