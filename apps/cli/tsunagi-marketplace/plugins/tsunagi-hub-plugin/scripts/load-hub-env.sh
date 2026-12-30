#!/bin/sh
# SessionStart: hub（~/hub/<org>/<repo>）の環境変数を、以後の Bash コマンドの直前に読み込ませる。
# 値は tsunagi のサーバーが hub-env.sh に書き出す（apps/server/src/lib/hub-env.ts）。
# ファイルを直接読むため、tsunagi が止まっていても効き、値の変更は次のコマンドから反映される。
[ -n "$CLAUDE_ENV_FILE" ] || exit 0

quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

plugin=$(quote "$CLAUDE_PLUGIN_ROOT")
# このセッションが Bash で始める別の claude（claude --bg 等）にも、同じ仕組みを引き継ぐ
cat >> "$CLAUDE_ENV_FILE" <<EOF
case ":\$CLAUDE_CODE_PLUGIN_DIRS:" in
  *:$plugin:*) ;;
  *) export CLAUDE_CODE_PLUGIN_DIRS=$plugin"\${CLAUDE_CODE_PLUGIN_DIRS:+:\$CLAUDE_CODE_PLUGIN_DIRS}" ;;
esac
EOF

# 1つ目は、プラグインが <データディレクトリ>/marketplace/plugins/ にある場合（本番）
for dir in "$CLAUDE_PLUGIN_ROOT/../../.." "$TSUNAGI_DATA_DIR" "$HOME/.tsunagi"; do
  [ -n "$dir" ] && [ -r "$dir/hub-env.sh" ] || continue
  file=$(quote "$(cd "$dir" && pwd -P)/hub-env.sh")
  printf '[ -r %s ] && . %s\n' "$file" "$file" >> "$CLAUDE_ENV_FILE"
  break
done
exit 0
