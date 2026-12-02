'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/button';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { registerFocusTarget, setFocusModalOpen } from '@/lib/focus-target';

export interface MarkdownEditorModalProps {
  open: boolean;
  onOpenChange: (details: { open: boolean }) => void;
  /** 編集確定時のコールバック。テキストを受け取り呼び出し元が処理する */
  onSubmit: (text: string) => void;
  initialValue?: string;
  title?: string;
  /** 確定ボタンのラベル（デフォルト: "Submit"） */
  submitLabel?: string;
}

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

export function MarkdownEditorModal({
  open,
  onOpenChange,
  onSubmit,
  initialValue = '',
  title = 'Editor',
  submitLabel = 'Submit',
}: MarkdownEditorModalProps) {
  const viewRef = useRef<EditorView | null>(null);
  const handleSubmitRef = useRef<() => void>(() => {});
  // エディタにフォーカスがあるかどうか。フォーカス中は Esc でのダイアログ閉じを無効化する
  const [isEditorFocused, setIsEditorFocused] = useState(false);

  function handleSubmit() {
    onSubmit(viewRef.current?.state.doc.toString() ?? '');
  }
  function handleCancel() {
    onOpenChange({ open: false });
  }
  useLayoutEffect(() => {
    handleSubmitRef.current = handleSubmit;
  });

  // 表示中はフォーカスの戻り先をモーダルにする（ウィンドウ復帰時に xterm へ奪われないように）
  useEffect(() => {
    setFocusModalOpen(open);
    if (!open) return;
    const unregister = registerFocusTarget('modal', () => viewRef.current?.focus());
    return () => {
      unregister();
      setFocusModalOpen(false);
    };
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(details) => {
        if (!details.open) onOpenChange(details);
      }}
      title={title}
      maxWidth="4xl"
      showCloseButton={true}
      trapFocus={false}
      restoreFocus={false}
      dismissOnEsc={!isEditorFocused}
      // ダイアログ表示後の初期フォーカスをエディタにする
      initialFocusEl={() => viewRef.current?.contentDOM ?? null}
    >
      <div className="space-y-4">
        <div
          className="border border-border rounded overflow-hidden"
          style={{ height: 'clamp(200px, 50vh, 600px)' }}
        >
          {/* ダイアログを開くたび（内容が変われば開いたままでも）作り直し、initialValue から始める */}
          <MarkdownEditor
            key={initialValue}
            defaultValue={initialValue}
            autoFocus
            onView={(view) => {
              viewRef.current = view;
            }}
            onSubmit={() => handleSubmitRef.current()}
            onFocusChange={setIsEditorFocused}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {isMac ? 'Cmd+Enter' : 'Ctrl+Enter'} で{submitLabel}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="lg" onClick={handleCancel}>
            Cancel
          </Button>
          <Button size="lg" onClick={handleSubmit}>
            {submitLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
