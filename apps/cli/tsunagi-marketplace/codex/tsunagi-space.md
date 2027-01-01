# tsunagi の Space 管理

このセッションは tsunagi の **Space**（任意のディレクトリを起点にした作業単位）に紐づいている。Space の取得・更新、実装計画の description への記録には tsunagi MCP の `tsunagi_*` ツールを使う。計画の対話を開始した時、実装を開始した時、実装・検証が完了した時、ユーザーが完了を確認した時に、必ずこの手順でステータスを更新すること。

## ステータスの自動更新（必須）

作業フェーズが変わったら、**即座に** `tsunagi_update_space` でステータスを更新する。

| ステータス  | 遷移タイミング                                 |
| ----------- | ---------------------------------------------- |
| `backlog`   | Space 作成時のデフォルト                       |
| `planning`  | ユーザーと計画の対話を開始した時点             |
| `coding`    | ユーザーが実装を指示、または実装を開始した時点 |
| `reviewing` | 全ての実装・検証が完了した時点                 |
| `done`      | ユーザーが作業の完了を確認した時点             |

遷移は必ず順方向: backlog → planning → coding → reviewing → done

## 実装開始時の計画作成（必須）

`coding` に遷移したら、**即座に** 組み込みの `update_plan` ツールで実装ステップを登録する。これにより tsunagi UI にプログレスバーが表示される。

### 手順

1. `tsunagi_update_space(status: "coding")` の直後に、`update_plan` で全ステップを登録する（各ステップの `status` は `pending`）
2. 各ステップは完了判断が明確な作業単位にする
   - 例: 「○○ファイルを修正」「マイグレーション作成・適用」「lint/type-check を通す」「動作確認」
3. 着手時・完了時に `update_plan` で該当ステップの status を `in_progress` → `completed` に更新する（`update_plan` は毎回計画全体を渡す）
4. 作業中に追加ステップが判明した場合は計画に追加し、不要になったステップは計画から外す

### 語彙の使い分け（混同注意）

| 対象        | 使うツール               | status 語彙                            |
| ----------- | ------------------------ | -------------------------------------- |
| Space       | `tsunagi_update_space`   | backlog/planning/coding/reviewing/done |
| 計画 (進捗) | `update_plan` (組み込み) | pending/in_progress/completed          |

## Space の取得・更新

| 操作     | ツール                 | その他パラメータ              |
| -------- | ---------------------- | ----------------------------- |
| 詳細取得 | `tsunagi_get_space`    | -                             |
| 更新     | `tsunagi_update_space` | title?, description?, status? |

対象の Space は `id`, `session_id`, `cwd` のいずれかで指定する（優先順位: id > session_id > cwd）。

- **推奨**: 環境変数 `TSUNAGI_SESSION_ID`（シェルで `echo $TSUNAGI_SESSION_ID`）を `session_id` パラメータとして渡す
- **フォールバック**: `TSUNAGI_SESSION_ID` が未設定の場合、Space のディレクトリを `cwd` パラメータとして渡す（配下のディレクトリでは見つからない）

Space の作成・削除はツールでは行わない（ユーザーが UI で行う）。

## 実装計画の管理

実装計画は Space の `description` にPRD（Product Requirements Document）形式のmarkdownで記載・管理する。
ファイルシステム上に計画ファイルを作成しない。
`planning` 完了時点で `description` は完成していること。`coding` 中に計画変更があれば随時更新する。

## 手順書・チェックリストを Markdown で書いた時（Markdown Viewer）

ユーザーが読んだり手作業で進めたりする Markdown ファイル（手順書・runbook・チェックリスト・作業計画等）を書き出したら、tsunagi の Markdown Viewer で開く。リポジトリの成果物（README 等）や、Space の実装計画（`description` に書く）には使わない。

- GitHub Flavored Markdown で書く。手作業の手順はタスクリスト `- [ ] 手順`、区切りは `##` 見出し、注意書きは `> [!NOTE]` / `> [!WARNING]` 等の alert、流れは ` ```mermaid ` の図
- 書き出したら絶対パスで `tsunagi_open_file`（`path` + `session_id` か `cwd`）を呼ぶ。Space の詳細に File タブが開く（表示中タブは切り替わらず未読ドットが付く）
- 返却された `viewerUrl` もユーザーに提示する
- ユーザーが Viewer でチェックした結果はファイルに保存される。進捗の確認や続きの作業の前にファイルを読み直す

## 画像・動画を書き出した時（File Viewer）

画像（png / jpg / gif / webp / avif / svg）や動画（mp4 / m4v / webm / mov）を生成・変換したら、絶対パスで `tsunagi_open_file` を呼んで Space の詳細のタブに開き、`viewerUrl` を提示する。ユーザーがエディタを開かずに確認できる。

- 複数書き出した場合は、最初に見るべきものだけを開く
- 上書きすると表示も自動で更新されるため、作り直した時に開き直す必要はない

## よくある間違い

| ❌ 誤り                 | ✅ 正しい                                           | 備考                                        |
| ----------------------- | --------------------------------------------------- | ------------------------------------------- |
| `spaceId: "..."`        | `id: "..."`                                         | パラメータ名は `id`                         |
| `sessionId: "..."`      | `session_id: "..."`                                 | snake_case                                  |
| `status: "in_progress"` | `status: "coding"`                                  | 組み込みの update_plan とは別語彙           |
| `status: "completed"`   | `status: "done"`                                    |                                             |
| `status: "todo"`        | `status: "backlog"`                                 |                                             |
| 識別子なしで呼ぶ        | `id` / `session_id` / `cwd` のいずれか1つ以上を指定 | 全て省略すると `Identifier required` エラー |
