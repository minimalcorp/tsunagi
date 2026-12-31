# Tsunagi (繋ぎ)

**Claude CLI を便利に使うためのローカル Web UI** です。いつもの `claude` をそのままブラウザで使い、複数の会社・repo で動くセッションをまとめて見られます。

- **Orgs** — 会社（GitHub の owner）ごとに `claude agents` を開き、返事待ちの数と通知を出す
- **Spaces** — 任意のディレクトリで Claude Code・Codex・OpenCode・ターミナルを動かす
- **Tasks** — 作業をボードで管理し、タスクごとの git worktree でエージェントを動かす
- 会社・repo ごとの環境変数と Claude アカウントを自動で使い分ける

## クイックスタート

```bash
npx @minimalcorp/tsunagi
```

[http://localhost:2791](http://localhost:2791) が開きます。使い方は [ドキュメント](https://minimalcorp.github.io/tsunagi/) を参照してください。

## 動作環境

- macOS / Linux（Windows は非サポート。WSL2 で動作する可能性はありますが保証しません）
- Node.js ≥ 20、Git ≥ 2.42
- Claude Code ≥ 2.1.358（Spaces・Tasks だけなら ≥ 2.1.280）。未導入でも起動後に画面から導入できます
- 任意: Codex CLI ≥ 0.162.0、OpenCode ≥ 2.4.5（Spaces・Tasks で使用）

## パッケージ

npm workspaces の monorepo です。

| 場所               | npm 公開               | 説明                                                     |
| ------------------ | ---------------------- | -------------------------------------------------------- |
| `apps/cli/`        | `@minimalcorp/tsunagi` | `tsunagi` コマンド。web・server・docs を同梱して起動する |
| `apps/server/`     | -                      | API・端末・DB (Fastify + Prisma + SQLite)                |
| `apps/web/`        | -                      | Web UI (Next.js)                                         |
| `apps/docs/`       | -                      | ドキュメントサイト (Nextra, GitHub Pages)                |
| `packages/shared/` | -                      | 共有の型                                                 |

## 開発セットアップ

依存関係はホストに入れず、Docker 内で動かします。

```bash
git clone https://github.com/minimalcorp/tsunagi.git
cd tsunagi

make up     # 起動。http://localhost:2891（docs は 2893）
make logs   # ログ
make down   # 停止

# コンテナ内でコマンドを実行
docker exec docker-tsunagi-1 npm run lint
```

## よく使うコマンド（コンテナ内のルートで実行）

| コマンド               | 説明                                        |
| ---------------------- | ------------------------------------------- |
| `npm run dev`          | 本体 + docs を並列起動（Ctrl+C で両方停止） |
| `npm run web:dev`      | Tsunagi 本体のみ開発モードで起動            |
| `npm run docs:dev`     | ドキュメントサイトのみ開発モードで起動      |
| `npm run build`        | 全ワークスペースをビルド                    |
| `npm run lint`         | 全ワークスペースで ESLint を実行            |
| `npm run type-check`   | 全ワークスペースで TypeScript 型チェック    |
| `npm run format`       | Prettier で全ファイルをフォーマット         |
| `npm run format:check` | Prettier でフォーマット差分チェック         |

## リリース

GitHub Actions の `Release` workflow を手動実行することで、`@minimalcorp/tsunagi`
の npm 公開、および docs の GitHub Pages デプロイを統合的に行えます:

1. GitHub の Actions タブから `Release` workflow を選択
2. 以下を入力して Run:
   - **target**: `all` / `tsunagi` / `docs` のいずれか
   - **version**: `patch` / `minor` / `major` (tsunagi にのみ適用)

詳細は [.github/workflows/release.yml](./.github/workflows/release.yml) を参照。

### 初回実行前の必須セットアップ

初めて `Release` workflow を実行する前に、以下を手動で設定しておく必要があります。

1. **npm Organization 準備**
   - npmjs.com で `@minimalcorp` organization を作成（未作成の場合）
   - `@minimalcorp/tsunagi` パッケージ名が未取得であることを確認

2. **npm Trusted Publisher を事前登録** (npm 側)
   - 本 workflow は **npm Trusted Publishing (OIDC)** を使用するため `NPM_TOKEN` は不要
   - npmjs.com で Trusted Publisher を追加: organization=`minimalcorp`, repository=`tsunagi`, workflow=`release.yml`, environment=`production-release`
   - パッケージがまだ存在しない段階でも "Pending Trusted Publisher" として事前登録可能

3. **GitHub Pages を Actions ソースに設定**
   - Settings → Pages → Source: `GitHub Actions` を選択（`Deploy from a branch` ではない）

4. **`production-release` Environment の作成と承認者設定**（必須）
   - Settings → Environments → `New environment` → 名前を `production-release` として作成
   - **Required reviewers** を有効化し、リリース承認権限を持つメンバー（自分自身でも可）を追加
   - Release workflow の `approve` job はこの Environment 配下で実行されるため、
     workflow 実行時に GitHub UI で明示的な承認操作が必要になる
   - `publish-tsunagi` / `deploy-docs` 両方がこの approval を通過した後でのみ実行される
   - 承認画面で main の最新状態（他 PR の merge 状況等）を目視確認してから承認する
     ことで、意図しない内容のリリースを防ぐ

5. **`main` ブランチ保護の bypass 設定**（保護ルールを設定している場合）
   - `Release` workflow は `npm version` で bump した commit と tag を `main` に直接 push する
   - main に `Require a pull request before merging` 等の保護ルールがある場合、push がブロックされる
   - `github-actions[bot]` は user role を持たないため、Bypass list に**明示的に**以下のいずれかを設定する必要がある:
     - 独立した **Deploy key** を発行し Bypass に追加（推奨）
     - 管理者ユーザーの **PAT** を `PAT_TOKEN` secret として登録し、workflow の `checkout` で使用
     - 管理者ユーザー自身を Bypass に追加（workflow を本人が起動する運用）
   - 保護ルールを main に設定していない場合は不要

これらを設定せずに workflow を実行すると、途中で失敗してバージョン番号だけが bump された中途半端な状態になる可能性があるので、**必ず事前に設定してください**。

### リリース中の concurrent push について

Release workflow には以下の保護機構が組み込まれています:

- **同時実行の排他制御**: `concurrency: release` group により、2つ目の Release workflow は1つ目の完了を待機します
- **Push retry with rebase**: workflow の checkout から push までの間に別の PR が main に merge された場合でも、自動で rebase してから retry します（最大3回）。rebase により merge 済みの内容を取り込んだ上で version bump commit を再適用するため、npm publish は最新の main 状態で行われます
- **Environment 承認ゲート**: 人間が承認するタイミングで main の状態を目視確認できるため、意図しない内容のリリースを事前に察知できます

## リポジトリ構成

```
tsunagi/
├── apps/
│   ├── cli/                  # @minimalcorp/tsunagi (npm 公開パッケージ)
│   ├── server/               # API・端末・DB
│   ├── web/                  # Web UI
│   └── docs/                 # ドキュメントサイト
├── packages/shared/          # 共有の型
├── docker/                   # 開発環境
├── .github/workflows/
│   ├── ci.yml                # PR CI (format / lint / type-check / build)
│   ├── release.yml           # 統合リリース (npm publish + Pages deploy)
│   └── cla.yml               # CLA Assistant bot
├── .husky/                   # Git hooks
├── package.json              # monorepo root (workspaces)
├── .prettierrc.json          # monorepo 共通 Prettier 設定
├── LICENSE                   # PolyForm Shield 1.0.0
├── CLA.md                    # Contributor License Agreement
├── CONTRIBUTING.md           # コントリビューションガイド
└── CLAUDE.md                 # Claude AI 向け作業ルール
```

## ライセンス

本リポジトリは [PolyForm Shield License 1.0.0](./LICENSE) のもとで公開されています。
これは source-available ライセンスであり、**競合製品化は禁止**されていますが、
個人利用・社内利用・通常の商用利用は自由です。詳細は [LICENSE](./LICENSE) を
参照してください。

## コントリビューション

Pull Request を送信する際は [CONTRIBUTING.md](./CONTRIBUTING.md) を参照し、
CLA Assistant bot の指示に従って [CLA](./CLA.md) への同意をお願いします。
