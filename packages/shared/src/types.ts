// Task型
export interface Task {
  id: string; // UUID
  title: string;
  description: string;
  status: 'backlog' | 'planning' | 'coding' | 'reviewing' | 'done';
  owner: string;
  repo: string;
  branch: string;
  baseBranch: string; // rebase/merge判定用のベースブランチ
  repoId: string; // Repository IDへの参照

  // Pull Request情報
  pullRequestUrl?: string;

  effort?: number;
  order: number;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
  tabs: Tab[]; // タブ管理（Phase 1で追加）
  needsRebase?: boolean; // base branchが進んでいてrebaseが必要か
  worktreePath?: string; // worktreeのフルパス（APIから返される）
}

// Todo型（Claude TodoWrite / TaskCreate / TaskUpdate hook由来）
// 'deleted' はデータ層で保持し、表示層（progress bar等）で除外する
export interface Todo {
  /** TaskCreate が採番したID（TodoWrite 由来の場合はなし） */
  id?: string;
  content: string;
  /** in_progress 中に表示する進行形の文言（例: "Running tests"） */
  activeForm?: string;
  status: 'pending' | 'in_progress' | 'completed' | 'deleted';
  /** 完了を待っている Task の ID */
  blockedBy?: string[];
}

/** ローカルLLMで Claude Code を動かすプロバイダー（実験的機能） */
export type LocalLlmProvider = 'ollama' | 'lmstudio';

/** タブで起動するコーディングエージェント（CLI） */
export type AgentId = 'claude' | 'codex';

/**
 * タブの起動モード。local: ローカルLLM（Settings で選んだ使用中のモデル）で claude を起動。
 * ollama / lmstudio は旧形式（local と同じ扱い）。
 * file: File Viewer（PTY を持たない。filePath の拡張子で Markdown / 画像 / 動画の viewer を選ぶ）。
 * DB 上の旧値 'markdown' はサーバーが読み出し時に 'file' へ正規化する
 */
export type TabMode = 'terminal' | 'claude' | 'codex' | 'local' | 'file' | LocalLlmProvider;

/** File Viewer が扱うファイルの種類（拡張子で決まる） */
export type FileViewerKind = 'markdown' | 'image' | 'video';

/** File Viewer で開けるファイル（一覧・編集履歴の 1 件） */
export interface ViewableFile {
  /** 絶対パス */
  path: string;
  /** 一覧の root（worktree）からの相対パス。root 外なら undefined */
  relativePath?: string;
  kind: FileViewerKind;
  mtimeMs: number;
}

// Tab型（タブとメッセージ履歴を分離）
export interface Tab {
  tab_id: string; // UUID（タブ作成時に生成）
  order: number; // タブ表示用の連番
  status: 'idle' | 'running' | 'waiting' | 'success' | 'error';
  // タブの起動モード（terminal: claude自動起動なし / local: ローカルLLMで claude を起動）
  mode: TabMode;
  /** success/error で完了したがタスク詳細でまだ確認していない（未読）か */
  unread: boolean;
  todos?: Todo[];
  /** エージェント側のセッションID（タブIDと別の ID を振るエージェントのみ。Codex の thread id） */
  agentSessionId?: string;
  /** ユーザー（または MCP）が付けたタブ名。未設定なら autoName → 既定表示（mode + 連番） */
  name?: string;
  /** エージェントのセッションタイトルから自動で付く名前 */
  autoName?: string;
  /** mode='file' のタブが表示するファイルの絶対パス（realpath） */
  filePath?: string;
  startedAt: string;
  completedAt?: string;
  updatedAt: string;
}

// Repository型
export interface Repository {
  id: string;
  owner: string;
  repo: string;
  cloneUrl: string;
  /** トップページでの列の表示順（昇順） */
  order: number;
  createdAt: string;
}

// EnvironmentVariable型
export interface EnvironmentVariable {
  key: string;
  value: string;
  scope: 'global' | 'owner' | 'repo';
  owner?: string;
  repo?: string;
  enabled: boolean; // 有効/無効フラグ（デフォルトtrue）
}

// ---- エージェントのプロファイル（Claude: CLAUDE_CONFIG_DIR / Codex: CODEX_HOME） ----

export interface AgentProfile {
  agent: AgentId;
  slug: string;
  name: string;
  /** 設定ディレクトリ（~/.tsunagi/<agent>-profiles/<slug>） */
  configDir: string;
}

/** ログイン状態（`claude auth status --json` / `codex login status` の要約） */
export interface AgentAuthStatus {
  loggedIn: boolean;
  authMethod?: string;
  email?: string;
  orgName?: string;
  subscriptionType?: string;
  /** CLI の実行自体に失敗した場合 */
  error?: string;
}

export interface AgentProfileWithStatus {
  agent: AgentId;
  /** システム既定（~/.claude / ~/.codex）は slug = 'default'、configDir = null */
  slug: string;
  name: string;
  configDir: string | null;
  status: AgentAuthStatus;
}

/** スコープごとのプロファイル割り当て */
export interface AgentProfileAssignment {
  /** このスコープに直接設定された slug。未設定（親を継承）は null */
  assigned: string | null;
  /** 継承を解決した結果の slug */
  effective: string;
}

/** エージェント CLI の導入状況 */
export interface AgentAvailability {
  agent: AgentId;
  installed: boolean;
  version?: string;
  /** tsunagi が必要とする最低バージョン以上か */
  supported: boolean;
  minVersion: string;
}

// ---- 実験的機能: ローカルLLM（Ollama / LM Studio）で Claude Code を起動する（global のみ） ----

/** 使用中のモデル（メモリに載せるのは常にこの1つ） */
export interface LocalLlmModelRef {
  provider: LocalLlmProvider;
  /** Ollama のモデル名 / LM Studio のモデルキー */
  model: string;
  /** コンテキスト長。Ollama は派生モデルに焼き込み、LM Studio は読み込み時に指定する */
  contextTokens: number;
}

export interface LocalLlmSettings {
  /** 使用中のモデル。未設定なら null */
  active: LocalLlmModelRef | null;
  /** 最後のリクエストからこの分数でモデルを解放する。0 なら自動解放しない */
  idleUnloadMinutes: number;
  /** tsunagi の終了時にモデルを解放する */
  unloadOnExit: boolean;
  /**
   * WebSearch の方式。
   * local: 組み込み WebSearch を無効化し、tsunagi の web_search MCP（SearXNG）を使う
   * ollama: 組み込み WebSearch を Ollama が ollama.com の Web 検索 API で代行（要サインイン。使用中が Ollama のときのみ）
   */
  webSearch: 'local' | 'ollama';
  /** ローカルLLMタブにのみ注入する追加の環境変数 */
  extraEnv: Record<string, string>;
}

/** 選択肢に出すモデル（有効なプロバイダーにダウンロード済みのもの） */
export interface LocalLlmModel {
  provider: LocalLlmProvider;
  model: string;
  displayName: string;
  /** mlx / gguf */
  format: string;
  sizeBytes: number;
  /** 最大コンテキスト長（不明なら null） */
  maxContextLength: number | null;
}

export type LocalLlmState =
  /** 使用中のモデルが未設定 */
  | 'unconfigured'
  /** 使用中のモデルはメモリにない（次のリクエストで読み込む） */
  | 'unloaded'
  | 'loading'
  | 'loaded'
  | 'error';

export interface LocalLlmStatus {
  state: LocalLlmState;
  active: LocalLlmModelRef | null;
  /** 応答生成中のリクエスト数（0 でないとモデルを切り替えられない） */
  inflight: number;
  /** 自動解放の予定時刻（ISO）。予定がなければ null */
  idleUnloadAt: string | null;
  error?: string;
}

// Ollama の接続設定
export interface OllamaSettings {
  enabled: boolean;
  /** Ollama の Anthropic 互換 API のベースURL（例: http://localhost:11434） */
  baseUrl: string;
}

/**
 * Ollama の ollama.com サインイン状態。
 * WebSearch を Ollama に代行させる場合、ollama.com の Web 検索 API を使うためサインインが必要。
 */
export type OllamaAccountStatus =
  | { signedIn: true; name: string }
  | { signedIn: false; signinUrl?: string };

/** Ollama サーバーの状態 */
export interface OllamaStatus {
  reachable: boolean;
  version?: string;
  /** メモリに読み込まれているモデル */
  loaded: Array<{ name: string; contextLength?: number }>;
  error?: string;
}

// LM Studio の接続設定
export interface LmStudioSettings {
  enabled: boolean;
  /** LM Studio サーバーのベースURL（例: http://localhost:1234） */
  baseUrl: string;
  /** 「Require Authentication」有効時の API トークン。空なら認証なし */
  apiToken: string;
  /** lms CLI のパス。空なら ~/.lmstudio/bin/lms → PATH の順で探す */
  lmsPath: string;
}

/** LM Studio の状態 */
export interface LmStudioStatus {
  /** lms CLI のパス（見つからなければ null） */
  lmsPath: string | null;
  /** ベースURLの API サーバーが応答するか */
  serverRunning: boolean;
  /** 読み込み済みのモデル */
  loaded: Array<{ key: string; instanceId: string; contextLength: number }>;
  error?: string;
}

/** lms load --estimate-only の結果 */
export interface LmStudioEstimate {
  /** 例: "26.64 GiB" */
  totalMemory: string | null;
  /** 例: "This model may be loaded based on your resource guardrails settings." */
  verdict: string | null;
}

/**
 * Claude Code の画面描画（TUI レンダラ）の設定。
 * fullscreen: true なら tsunagi が起動する claude に CLAUDE_CODE_NO_FLICKER=1 を渡す。
 * false なら何も渡さず、Claude Code 自身の設定（/tui）に従う
 */
export interface ClaudeTuiSettings {
  fullscreen: boolean;
}

// ローカル検索（SearXNG）。Ollama / LM Studio タブの web_search MCP から使う
/**
 * SearXNG の起動方法。
 * auto: searxng-run があればそれを、なければ Docker を使う
 */
export type SearxngMethod = 'auto' | 'process' | 'docker';

/** 実際に使う（使った）起動方法 */
export type SearxngRunner = 'process' | 'docker';

export interface SearxngSettings {
  port: number;
  method: SearxngMethod;
  /** searxng-run のパス。空なら PATH から探す */
  binPath: string;
  /** SearXNG の設定ファイル。空なら tsunagi が生成したものを使う（searxng-run のみ） */
  settingsPath: string;
  /** Docker で起動するときのコンテナ名。無ければ tsunagi が作成する */
  dockerContainer: string;
}

export type SearxngState =
  | 'stopped'
  | 'starting'
  /** tsunagi が起動した */
  | 'running'
  /** tsunagi 外で起動済み（tsunagi は止めない） */
  | 'external'
  | 'not-installed'
  | 'error';

export interface SearxngStatus {
  state: SearxngState;
  url: string;
  /** Ollama / LM Studio のどちらかが有効（= 自動起動の対象） */
  required: boolean;
  binPath: string | null;
  /**
   * 起動・停止に使う方法。running なら tsunagi が起動に使ったもの、
   * 停止中なら次に起動するときに使うもの。使える方法が無ければ null
   */
  runner: SearxngRunner | null;
  /** Docker の状況（runner が docker のときの表示用） */
  docker: {
    /** docker コマンドのパス。見つからなければ null */
    binPath: string | null;
    container: string;
    /** コンテナが作成済みか（Docker が応答しない場合は null） */
    containerExists: boolean | null;
  };
  /** 起動中の進捗（イメージ取得中など） */
  message?: string;
  error?: string;
}

// API Request/Response型
export interface ApiResponse<T> {
  data: T;
  error?: string;
}

/** npm に公開された最新バージョンとの比較結果（GET /api/version, socket `version:status`） */
export interface UpdateStatus {
  /** 実行中のバージョン。dev 起動など不明な場合は null（確認しない） */
  current: string | null;
  /** npm registry の latest。未取得なら null */
  latest: string | null;
  updateAvailable: boolean;
  /** 最後に registry の確認に成功した時刻（ISO 8601） */
  checkedAt: string | null;
  autoUpdate: AutoUpdateStatus;
  /** `tsunagi` コマンド（entry）が古く、再インストールしてほしい。自動更新は続く */
  entryOutdated: boolean;
}

/** GitHub Release のノート（GET /api/version/release-notes） */
export interface ReleaseNote {
  version: string;
  /** Release ページの URL */
  url: string;
  /** Markdown 本文（重複する見出しと Full Changelog 行は除去済み） */
  body: string;
  publishedAt: string | null;
}

/**
 * 新しいバージョンの自動インストールの状態。
 * - disabled: 自動更新できない（npm 以外での実行・dev 起動）。手動更新を案内する
 * - installing: ~/.tsunagi/versions にインストール中
 * - ready: インストール済み。再起動で適用できる
 * - error: インストール失敗、または起動に失敗してロールバックした
 */
export type AutoUpdateState = 'disabled' | 'idle' | 'installing' | 'ready' | 'error';

export interface AutoUpdateStatus {
  state: AutoUpdateState;
  /** installing / ready / error の対象バージョン */
  version: string | null;
  error: string | null;
}

/** 再起動を妨げている実行中（running / waiting）のタスク（POST /api/version/restart の 409） */
export interface RestartBlocker {
  taskId: string;
  title: string;
}
