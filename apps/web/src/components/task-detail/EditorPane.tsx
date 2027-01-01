'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { SendHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  MarkdownEditor,
  createMarkdownState,
  replaceDoc,
  setEditorState,
} from '@/components/MarkdownEditor';
import { useSubmitOnSend } from '@/hooks/useTaskViewMode';
import {
  getFocusTarget,
  registerFocusTarget,
  restoreFocus,
  setPaneFocusTarget,
} from '@/lib/focus-target';

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

const NO_TAB_DRAFT_ID = '__none__';

/**
 * タブごとの下書き。内容と Undo 履歴を EditorState ごと保持し、タブ切り替えで載せ替える。
 * 表示モードの切り替えでアンマウントされても残すため、モジュールに置く（リロードでは保持しない）。
 */
const draftStates = new Map<string, EditorState>();

function draftStateFor(key: string): EditorState {
  let state = draftStates.get(key);
  if (!state) {
    state = createMarkdownState('');
    draftStates.set(key, state);
  }
  return state;
}

interface EditorPaneProps {
  /** 下書きを持つタブ ID。未選択なら null */
  draftId: string | null;
  /** 存在するタブ ID。消えたタブの下書きを破棄するのに使う */
  draftIds: string[];
  /** 送信先のタブが接続中か */
  canSend: boolean;
  /** アクティブなタブへ送信する。送信できたら true */
  onSend: (text: string, submit: boolean) => boolean;
}

/**
 * アクティブなタブへ送る Markdown を書くペイン。
 * 内容はエディタの EditorState が持つ（uncontrolled）。React の state で value を制御すると、
 * IME 変換中に古い value で全体が書き換わり、変換が壊れるため。
 */
export function EditorPane({ draftId, draftIds, canSend, onSend }: EditorPaneProps) {
  const { submitOnSend, setSubmitOnSend } = useSubmitOnSend();
  const viewRef = useRef<EditorView | null>(null);
  const draftKey = draftId ?? NO_TAB_DRAFT_ID;
  // 今エディタに載っている下書きのキー
  const loadedKeyRef = useRef(draftKey);
  // 送信ボタンの活性判定にだけ使う。真偽値が変わらない限り再レンダーされない
  const [isEmpty, setIsEmpty] = useState(true);
  const readOnly = draftId === null;
  const isSendable = canSend && !isEmpty;

  function syncIsEmpty(text: string) {
    setIsEmpty(text.trim() === '');
  }

  function handleSend() {
    const view = viewRef.current;
    if (!view || !canSend) return;
    const text = view.state.doc.toString();
    if (text.trim() === '') return;
    if (!onSend(text, submitOnSend)) return;
    // Undo で戻せるよう編集操作で消す
    replaceDoc(view, '');
    // 確定まで済んだら、続きの操作（応答の確認・選択肢への回答等）をする端末へ移す
    if (submitOnSend) {
      setPaneFocusTarget('terminal');
      restoreFocus();
    }
  }

  // エディタのキーハンドラは生成時に一度だけ登録されるため、最新の処理を ref で参照する
  const handleSendRef = useRef(handleSend);
  useLayoutEffect(() => {
    handleSendRef.current = handleSend;
  });

  useEffect(() => registerFocusTarget('editor', () => viewRef.current?.focus()), []);

  // タブが切り替わったら、そのタブの下書きへ載せ替える
  useEffect(() => {
    const view = viewRef.current;
    if (!view || loadedKeyRef.current === draftKey) return;
    draftStates.set(loadedKeyRef.current, view.state);
    loadedKeyRef.current = draftKey;
    setEditorState(view, draftStateFor(draftKey), readOnly);
    syncIsEmpty(view.state.doc.toString());
  }, [draftKey, readOnly]);

  // 削除されたタブの下書きを破棄する
  useEffect(() => {
    // 表示中の下書きは、タブ切り替えが反映されるまで残す
    const alive = new Set([...draftIds, draftKey]);
    for (const key of draftStates.keys()) {
      if (!alive.has(key)) draftStates.delete(key);
    }
  }, [draftIds, draftKey]);

  function handleView(view: EditorView | null) {
    if (!view) {
      // アンマウント時は編集中の内容を下書きへ戻す
      if (viewRef.current) draftStates.set(loadedKeyRef.current, viewRef.current.state);
      viewRef.current = null;
      return;
    }
    viewRef.current = view;
    loadedKeyRef.current = draftKey;
    setEditorState(view, draftStateFor(draftKey), readOnly);
    syncIsEmpty(view.state.doc.toString());
    if (getFocusTarget() === 'editor') view.focus();
  }

  return (
    <div className="flex flex-col h-full min-h-0 overflow-hidden">
      <div className="flex-1 min-h-0">
        <MarkdownEditor
          readOnly={readOnly}
          onView={handleView}
          onChange={syncIsEmpty}
          onSubmit={() => handleSendRef.current()}
          onFocusChange={(focused) => {
            if (focused) setPaneFocusTarget('editor');
          }}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 p-2 border-t border-border flex-shrink-0">
        <span className="mr-auto text-xs text-muted-foreground">
          {isMac ? 'Cmd+Enter' : 'Ctrl+Enter'} で送信
        </span>
        <label
          className="flex items-center gap-1.5 text-xs text-foreground cursor-pointer select-none"
          title="ON: 送信後に Enter を押して確定し、端末へフォーカスを移します。OFF: テキストを入力するだけで確定しません"
        >
          <input
            type="checkbox"
            checked={submitOnSend}
            onChange={(e) => setSubmitOnSend(e.target.checked)}
            className="size-3.5 accent-primary"
          />
          送信後にEnter
        </label>
        <Button size="sm" onClick={handleSend} disabled={!isSendable}>
          <SendHorizontal className="w-4 h-4" />
          送信
        </Button>
      </div>
    </div>
  );
}
