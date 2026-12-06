'use client';

import { useId, type AnimationEventHandler } from 'react';
import { cn } from '@/lib/utils';
import {
  HEAD_END,
  HEAD_START,
  LENGTH_BLUE,
  LENGTH_HEAD_END,
  LENGTH_HEAD_START,
  LENGTH_PURPLE,
  RIBBON_BLUE,
  RIBBON_PURPLE,
  ROUTE_BLUE,
  ROUTE_PURPLE,
  VIEW_BOX,
} from './tsunagi-mark-geometry';
import styles from './tsunagi-mark.module.css';

interface TsunagiMarkProps {
  /**
   * progress: 一定の長さの光が、紫の矢印から青の矢印へ経路を流れ続ける
   * complete: 何も描かれていない状態から全体を描く完了アニメーション（終わると onAnimationEnd）
   */
  mode: 'progress' | 'complete';
  className?: string;
  onAnimationEnd?: AnimationEventHandler<SVGSVGElement>;
}

/** tsunagi のロゴを、紫の矢印から青の矢印へ描いていくアニメーション */
export function TsunagiMark({ mode, className, onAnimationEnd }: TsunagiMarkProps) {
  // url(#id) で参照するため、useId の記号を取り除く
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradient = `url(#${id}-gradient)`;

  return (
    <svg
      viewBox={VIEW_BOX}
      fill="none"
      aria-hidden="true"
      className={cn(styles.mark, styles[mode], className)}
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
      </defs>

      {/* 描かれていない部分のロゴ */}
      <path d={RIBBON_PURPLE} fill={gradient} opacity={0.16} />
      <path d={RIBBON_BLUE} fill={gradient} opacity={0.16} />

      <g clipPath={`url(#${id}-purple)`} stroke={gradient}>
        <path
          className={cn(styles.segment, styles.headStart)}
          d={HEAD_START}
          pathLength={LENGTH_HEAD_START}
          strokeWidth={200}
        />
        <path
          className={cn(styles.segment, styles.purple)}
          d={ROUTE_PURPLE}
          pathLength={LENGTH_PURPLE}
          strokeWidth={130}
          strokeLinejoin="round"
        />
      </g>
      <g clipPath={`url(#${id}-blue)`} stroke={gradient}>
        <path
          className={cn(styles.segment, styles.blue)}
          d={ROUTE_BLUE}
          pathLength={LENGTH_BLUE}
          strokeWidth={130}
          strokeLinejoin="round"
        />
        <path
          className={cn(styles.segment, styles.headEnd)}
          d={HEAD_END}
          pathLength={LENGTH_HEAD_END}
          strokeWidth={160}
        />
      </g>
    </svg>
  );
}
