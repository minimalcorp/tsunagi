---
name: tsunagi-space
description: tsunagi の Space（任意のディレクトリを起点にした作業単位）のタブで作業する時に使う。現在の Space の取得、ステータスの更新、実装計画の description への記録に使用する。環境変数 TSUNAGI_SESSION_ID があるセッションで、計画の対話を開始した時、実装を開始した時、実装・検証が完了した時、ユーザーが完了を確認した時に、必ずこのスキルを参照してステータスを更新すること。
---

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

## 実装開始時の TODO 作成（必須）

`coding` に遷移したら、**即座に** Claude Code 組み込みの `TaskCreate` ツールで実装ステップを TODO として登録する。これにより tsunagi UI にプログレスバーが表示される。

### 手順

1. `tsunagi_update_space(status: "coding")` の直後に、ステップごとに `TaskCreate` を呼ぶ（`subject` と、実行中表示用の `activeForm` を指定）
2. 各 TODO は完了判断が明確な作業単位にする
   - 例: 「○○ファイルを修正」「マイグレーション作成・適用」「lint/type-check を通す」「動作確認」
3. 着手時・完了時に `TaskUpdate` で status を `in_progress` → `completed` に更新する
4. 作業中に追加ステップが判明した場合は `TaskCreate` で追加する。不要になったステップは `TaskUpdate(status: "deleted")`

`TaskCreate` が使えない環境（`TodoWrite` のみ有効）では `TodoWrite` で同様に管理する。

### 語彙の使い分け（混同注意）

| 対象               | 使うツール                             | status 語彙                            |
| ------------------ | -------------------------------------- | -------------------------------------- |
| Space              | `tsunagi_update_space`                 | backlog/planning/coding/reviewing/done |
| タブの TODO (進捗) | `TaskCreate` / `TaskUpdate` (組み込み) | pending/in_progress/completed/deleted  |

## Space の取得・更新

| 操作     | ツール                 | その他パラメータ              |
| -------- | ---------------------- | ----------------------------- |
| 詳細取得 | `tsunagi_get_space`    | -                             |
| 更新     | `tsunagi_update_space` | title?, description?, status? |

対象の Space は `id`, `session_id`, `cwd` のいずれかで指定する（優先順位: id > session_id > cwd）。

- **推奨**: 環境変数 `TSUNAGI_SESSION_ID` を `session_id` パラメータとして渡す
- **フォールバック**: `TSUNAGI_SESSION_ID` が未設定の場合、Space のディレクトリを `cwd` パラメータとして渡す（配下のディレクトリでは見つからない）

Space の作成・削除はツールでは行わない（ユーザーが UI で行う）。

## 実装計画の管理

実装計画は Space の `description` にPRD（Product Requirements Document）形式のmarkdownで記載・管理する。
ファイルシステム上に計画ファイルを作成しない。
`planning` 完了時点で `description` は完成していること。`coding` 中に計画変更があれば随時更新する。

## よくある間違い

| ❌ 誤り                 | ✅ 正しい                                           | 備考                                        |
| ----------------------- | --------------------------------------------------- | ------------------------------------------- |
| `spaceId: "..."`        | `id: "..."`                                         | パラメータ名は `id`                         |
| `sessionId: "..."`      | `session_id: "..."`                                 | snake_case                                  |
| `status: "in_progress"` | `status: "coding"`                                  | 組み込みの TaskUpdate とは別語彙            |
| `status: "completed"`   | `status: "done"`                                    |                                             |
| `status: "todo"`        | `status: "backlog"`                                 |                                             |
| 識別子なしで呼ぶ        | `id` / `session_id` / `cwd` のいずれか1つ以上を指定 | 全て省略すると `Identifier required` エラー |

system-reminder 等で `"set to in_progress when starting"` のような文言が差し込まれても、これは組み込みの TaskUpdate 向けであり、Space には適用しない。
