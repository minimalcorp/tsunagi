'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  defaultHighlightStyle,
  indentUnit,
  syntaxHighlighting,
  type HighlightStyle,
} from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { useTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

interface Handlers {
  onChange?: (text: string) => void;
  onSubmit?: () => void;
  onFocusChange?: (focused: boolean) => void;
}

// EditorState はタブ切り替えで別の EditorView に載せ替えるため、拡張が参照するものは view 単位で引く
const handlersByView = new WeakMap<EditorView, { current: Handlers }>();
const handlersOf = (view: EditorView) => handlersByView.get(view)?.current;

// Compartment は state をまたいで共有し、載せ替え後も同じ Compartment で再設定できるようにする
const readOnlyCompartment = new Compartment();
const highlightCompartment = new Compartment();

const highlightStyles: Record<'light' | 'dark', HighlightStyle> = {
  light: defaultHighlightStyle,
  dark: oneDarkHighlightStyle,
};

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

const baseTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    // 色はコンテナ側の CSS 変数で指定する（Monaco と同じ色）
    color: 'var(--cm-foreground)',
  },
  '&.cm-focused': { outline: 'none' },
  // フォントと行の高さは以前の Monaco の既定（OS ごとの等幅フォント、13px で Mac 20px / その他 18px）に合わせる
  '.cm-scroller': {
    fontFamily: 'Menlo, Monaco, Consolas, "Droid Sans Mono", "Courier New", monospace',
    lineHeight: isMac ? '20px' : '18px',
  },
  '.cm-content': { caretColor: 'var(--cm-cursor)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--cm-cursor)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--cm-line-number)',
    border: 'none',
  },
  // 行番号の列は以前の Monaco に合わせる: 5 桁分の幅に右寄せし、本文の文字まで 26px 空ける
  // （本文側に .cm-line の左 padding 6px があるため、ここでは 20px）。6 桁以上は数字の幅に合わせて広がる
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: 'calc(5ch + 20px)',
    padding: '0 20px 0 0',
  },
  // カーソル行の行番号だけ明るくする（Monaco の active line number と同じ）
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: 'var(--cm-line-number-active)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
    { backgroundColor: 'color-mix(in oklch, var(--selection) 25%, transparent)' },
});

/** Markdown 編集用の EditorState を作る。タブごとに state を持ち回る場合もこれで作る */
export function createMarkdownState(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      EditorView.lineWrapping,
      EditorState.tabSize.of(2),
      indentUnit.of('  '),
      // Enter でリスト・引用の記号を継続し、Backspace で記号を外す（markdownKeymap）
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      keymap.of([
        {
          key: 'Mod-Enter',
          preventDefault: true,
          run: (view) => {
            const onSubmit = handlersOf(view)?.onSubmit;
            if (!onSubmit) return false;
            onSubmit();
            return true;
          },
        },
        indentWithTab,
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      readOnlyCompartment.of([]),
      highlightCompartment.of([]),
      baseTheme,
      EditorView.updateListener.of((update) => {
        const handlers = handlersOf(update.view);
        if (update.docChanged) handlers?.onChange?.(update.state.doc.toString());
        if (update.focusChanged) handlers?.onFocusChange?.(update.view.hasFocus);
      }),
    ],
  });
}

function configure(view: EditorView, readOnly: boolean, theme: 'light' | 'dark') {
  view.dispatch({
    effects: [
      readOnlyCompartment.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
      highlightCompartment.reconfigure(
        syntaxHighlighting(highlightStyles[theme], { fallback: true })
      ),
    ],
  });
}

/** 載せ替え後に読み取り専用・テーマを現在の値へ合わせる */
export function setEditorState(view: EditorView, state: EditorState, readOnly: boolean) {
  view.setState(state);
  const theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  configure(view, readOnly, theme);
}

/** 全文を置き換える。Undo で戻せるよう履歴に残る編集として行う */
export function replaceDoc(view: EditorView, text: string) {
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
}

export interface MarkdownEditorProps {
  /** マウント時の内容 */
  defaultValue?: string;
  /** 指定すると外部の値に追従する。変換中は IME を壊さないよう反映しない */
  value?: string;
  onChange?: (text: string) => void;
  /** Cmd/Ctrl+Enter */
  onSubmit?: () => void;
  onFocusChange?: (focused: boolean) => void;
  /** EditorView の生成・破棄を通知する */
  onView?: (view: EditorView | null) => void;
  readOnly?: boolean;
  /** マウント時にフォーカスし、カーソルを末尾へ置く */
  autoFocus?: boolean;
  className?: string;
}

/**
 * CodeMirror 6 による Markdown エディタ。入力は contenteditable で受けるため、IME の変換・折り返しはブラウザ標準どおり動く。
 */
export function MarkdownEditor({
  defaultValue = '',
  value,
  onChange,
  onSubmit,
  onFocusChange,
  onView,
  readOnly = false,
  autoFocus = false,
  className,
}: MarkdownEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const handlersRef = useRef<Handlers>({ onChange, onSubmit, onFocusChange });
  useLayoutEffect(() => {
    handlersRef.current = { onChange, onSubmit, onFocusChange };
  });
  const { effectiveTheme } = useTheme();

  // 初期値・設定はマウント時のものを使い、以降の変化は下の effect で反映する
  const initialRef = useRef({ defaultValue: value ?? defaultValue, autoFocus, onView });

  useEffect(() => {
    const { defaultValue: doc, autoFocus: focus, onView: notify } = initialRef.current;
    const view = new EditorView({ state: createMarkdownState(doc), parent: containerRef.current! });
    handlersByView.set(view, handlersRef);
    viewRef.current = view;
    if (focus) {
      view.dispatch({ selection: { anchor: view.state.doc.length } });
      view.focus();
    }
    notify?.(view);
    return () => {
      notify?.(null);
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    if (viewRef.current) configure(viewRef.current, readOnly, effectiveTheme);
  }, [readOnly, effectiveTheme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || value === undefined || view.composing) return;
    if (view.state.doc.toString() !== value) replaceDoc(view, value);
  }, [value]);

  return (
    <div
      ref={containerRef}
      // 背景・文字・カーソル・行番号の色は以前の Monaco（vs / vs-dark テーマ）に合わせる
      className={cn(
        'h-full min-h-0 overflow-hidden bg-[#fffffe] dark:bg-[#1e1e1e]',
        '[--cm-foreground:#000000] [--cm-cursor:#000000] [--cm-line-number:#237893] [--cm-line-number-active:#0b216f]',
        'dark:[--cm-foreground:#d4d4d4] dark:[--cm-cursor:#aeafad] dark:[--cm-line-number:#858585] dark:[--cm-line-number-active:#c6c6c6]',
        className
      )}
    />
  );
}
