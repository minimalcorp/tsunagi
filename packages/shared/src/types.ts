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

/** タブで起動するコーディングエージェント（CLI） */
export type AgentId = 'claude' | 'codex' | 'opencode';

/**
 * ログインとプロファイル（設定ディレクトリの切り替え）を持つエージェント。
 * OpenCode はローカルLLM（Ollama / LM Studio）専用でログインが不要なため含めない
 */
export type ProfileAgentId = Exclude<AgentId, 'opencode'>;

/**
 * タブの起動モード。
 * file: File Viewer（PTY を持たない。filePath の拡張子で Markdown / 画像 / 動画の viewer を選ぶ）。
 * DB 上の旧値 'markdown' はサーバーが読み出し時に 'file' へ正規化する
 */
export type TabMode = 'terminal' | 'claude' | 'codex' | 'opencode' | 'file';

/** エージェントの通知の種類（完了 / エラー / ユーザーの応答待ち）。エージェントを問わず共通 */
export type AgentNotifyKind = 'success' | 'error' | 'question';

interface AgentNotifyEventBase {
  kind: AgentNotifyKind;
  tabId: string;
  /** タブ名（ユーザーが付けた名前 → 自動の名前）。無ければ null */
  tabName: string | null;
}

/** Task のタブの通知 */
export interface TaskAgentNotifyEvent extends AgentNotifyEventBase {
  ownerKind: 'task';
  taskId: string;
  taskTitle: string;
  owner: string;
  repo: string;
}

/** Space のタブの通知 */
export interface SpaceAgentNotifyEvent extends AgentNotifyEventBase {
  ownerKind: 'space';
  spaceId: string;
  spaceTitle: string;
  /** 作業ディレクトリの絶対パス */
  path: string;
}

/** 会社（hub）のセッションの通知。タブを持たないため tabId は Claude の session_id */
export interface OrgAgentNotifyEvent extends AgentNotifyEventBase {
  ownerKind: 'org';
  org: string;
  /** 会社のフォルダ直下で動いているセッションは null */
  repo: string | null;
}

/** 会社の repo 1 つ分 */
export interface OrgRepo {
  name: string;
  path: string;
  /** Claude Code で信頼済みか（信頼していない repo のセッションは claude agents から始められない） */
  trusted: boolean;
}

/** 会社（<hub>/<org>）1 つ分。フォルダを正とする */
export interface OrgSummary {
  name: string;
  path: string;
  repos: OrgRepo[];
  /** 返事を待っているセッションの数 */
  waiting: number;
}

export interface OrgsState {
  hubRoot: string;
  orgs: OrgSummary[];
}

/** 「会社を追加」で選べる repo */
export interface RepoCandidate {
  owner: string;
  repo: string;
  private: boolean;
  /** tsunagi に登録済み（Tasks・環境変数で使っている） */
  registered: boolean;
  /** hub に clone 済み */
  cloned: boolean;
}

export interface RepoCandidates {
  candidates: RepoCandidate[];
  /** GitHub から一覧を取れなかった理由（登録済みの repo だけは candidates に入る） */
  githubError: string | null;
}

export interface CloneToHubResult {
  owner: string;
  repo: string;
  path: string;
  /** 既に clone 済みで、clone しなかった */
  existed: boolean;
}

/** 初回の準備（/setup）の状態。保存せず、毎回調べ直す */
export interface SetupStatus {
  claude: {
    installed: boolean;
    /** Orgs（claude agents）に使えるバージョンか */
    supported: boolean;
    version?: string;
    minVersion: string;
    loggedIn: boolean;
    account?: string;
  };
  github: {
    installed: boolean;
    /** この環境で gh を入れるコマンドがあるか（Homebrew）。無ければ公式の案内を出す */
    installable: boolean;
    loggedIn: boolean;
    account?: string;
  };
}

/**
 * エージェントの通知（サーバーが全クライアントへ 'agent-notify' で配信する）。
 * タブの持ち主（Task / Space）ごとに中身と開く先が違うため ownerKind で分ける
 */
export type AgentNotifyEvent = TaskAgentNotifyEvent | SpaceAgentNotifyEvent | OrgAgentNotifyEvent;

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
  // タブの起動モード（terminal: claude自動起動なし）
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

// ---- Space（任意のディレクトリを起点にした作業単位。Task とは別エンティティ） ----

/** タブの持ち主の種類。Task（1 task = 1 worktree）か Space（1 directory = 1 Space） */
export type TabOwnerKind = 'task' | 'space';

export interface Space {
  id: string;
  title: string;
  description: string;
  status: Task['status'];
  /** 作業ディレクトリの絶対パス（realpath） */
  path: string;
  order: number;
  deletedAt?: string;
  createdAt: string;
  updatedAt: string;
  tabs: Tab[];
}

/**
 * Space に使うパスの判定結果（POST /api/spaces/validate）。
 * - ok: 既存のディレクトリ
 * - create: 存在しない（親をたどって作成できる）。作成の確認が必要
 * - managed-repo: tsunagi が管理するリポジトリ領域（bare / .default / Task の無い worktree）。選べない
 * - tsunagi-data: その他の tsunagi のデータディレクトリ配下。選べない
 * - space-exists: 同じパスの Space がある（spaceId あり）。作らずにその Space を開く
 * - not-dir: ファイルなど、ディレクトリでないものがある
 * - invalid: 絶対パスでない等
 */
export type SpacePathStatus =
  | 'ok'
  | 'create'
  | 'managed-repo'
  | 'tsunagi-data'
  | 'space-exists'
  | 'not-dir'
  | 'invalid';

/** 作成はできるが知らせておくこと */
export type SpacePathWarning =
  /** 他の Space の祖先・子孫（同じファイルを複数の agent が編集しうる） */
  | { kind: 'nested'; spaces: { id: string; title: string; path: string }[] }
  /** Task の worktree（Task と同じファイルを編集することになる） */
  | { kind: 'managed-task'; task: { id: string; title: string } }
  /** tsunagi のデータディレクトリを含む（例: ホームディレクトリ） */
  | { kind: 'contains-tsunagi' };

export interface SpacePathValidation {
  status: SpacePathStatus;
  /** 正規化した絶対パス（存在すれば realpath） */
  path: string;
  /** 理由の説明（拒否・作成時） */
  message?: string;
  /** git リポジトリなら現在のブランチ（detached / unborn は undefined） */
  git?: { branch?: string };
  /** managed-repo */
  repo?: { owner: string; repo: string };
  /** space-exists */
  space?: { id: string; title: string };
  warnings: SpacePathWarning[];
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
  agent: ProfileAgentId;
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
  agent: ProfileAgentId;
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

/**
 * Claude Code の画面描画（TUI レンダラ）の設定。
 * fullscreen: true なら tsunagi が起動する claude に CLAUDE_CODE_NO_FLICKER=1 を渡す。
 * false なら何も渡さず、Claude Code 自身の設定（/tui）に従う
 */
export interface ClaudeTuiSettings {
  fullscreen: boolean;
}

/** Space のディレクトリごと削除できるか */
export interface SpaceDirectoryCheck {
  /**
   * ディレクトリごと削除できない理由（消せるなら無し）。
   * missing: 存在しない / moved: 作成時と別の場所を指している / protected: ホームや tsunagi のデータを含む
   */
  blocked?: 'missing' | 'moved' | 'protected';
  /** 削除すると失われる git の変更の件数（git 管理外・判定できない時は無し） */
  git?: { uncommitted: number; unpushed: number };
}

/** Space を削除する前の確認 */
export interface SpaceDeleteCheck {
  /** 実行中（running / waiting）のタブ。あれば削除できない */
  busyTabs: (Pick<Tab, 'mode'> & { tabId: string; name: string | null; autoName: string | null })[];
  /** このディレクトリの中にある他の Space（孫以下も含む）。あれば削除できない */
  childSpaces: Pick<Space, 'id' | 'title' | 'path'>[];
  directory: SpaceDirectoryCheck;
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

/** 再起動を妨げている実行中（running / waiting）のタブの持ち主（POST /api/version/restart の 409） */
export interface RestartBlocker {
  kind: TabOwnerKind;
  /** Task または Space の id */
  id: string;
  title: string;
}
