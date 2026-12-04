import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * タスク詳細・未選択画面のヘッダー左端のボードへ戻るリンク。
 * Link にしてトップの RSC とチャンクを先読みさせる（router.push だと戻る時に取りに行く）
 */
export function BackToBoardLink() {
  return (
    <Link
      href="/"
      className={cn(
        buttonVariants({ variant: 'ghost' }),
        'text-primary font-medium hover:bg-primary/10 hover:text-foreground'
      )}
    >
      <ArrowLeft className="w-4 h-4" />
      Back to Board
    </Link>
  );
}
