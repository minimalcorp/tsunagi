---
name: file-viewer
description: 画像（png / jpg / gif / webp / avif / svg）や動画（mp4 / webm / mov）を生成・作成・変換した時、またはユーザーに見てほしいファイルがある時に使う。tsunagi の File Viewer をタスク / Space の詳細のタブとして開き、ユーザーがエディタやファイラーを開かずに確認できるようにする。
---

## いつ使うか

ユーザーが中身を目で確認したいファイルを**書き出した直後**。

- 画像生成（ComfyUI 等）・スクリーンショット・グラフ・図の書き出し
- 動画・アニメーションの書き出し、変換（ffmpeg 等）
- Markdown の手順書・チェックリストは `markdown-viewer` skill に従う（開き方は同じ）

1 回の作業で複数書き出した場合は、ユーザーが最初に見るべきものだけを開く（大量のタブを開かない）。

## 開き方

1. 絶対パスで `tsunagi_open_file` を呼ぶ（worktree 外のファイルも可）
   - 現在のタスク（または Space）の指定は `tsunagi-task` skill と同じ（`session_id` に環境変数 `TSUNAGI_SESSION_ID`、無ければ `cwd`）
   - 同じファイルのタブがあれば再利用される。ユーザーの表示中タブは切り替わらず、タブに未読ドットが付く
   - ファイルを上書きすると表示も自動で更新されるため、作り直した時に開き直す必要はない
2. 返却された `viewerUrl` をユーザーに提示する（ターミナルからクリックでブラウザ表示できる）

対応する拡張子: `.md` `.markdown` / `.png` `.jpg` `.jpeg` `.gif` `.webp` `.avif` `.svg` / `.mp4` `.m4v` `.webm` `.mov`。それ以外は開けないので、必要なら対応形式に変換してから開く。

`tsunagi_open_file` が使えない環境では、次の URL を提示する（パスは URL エンコードする）:

```
http://localhost:${TSUNAGI_SERVER_PORT:-2791}/api/files/raw?path=<絶対パス>
```
