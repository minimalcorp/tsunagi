#!/bin/sh
# 会社ごとの「返事待ち」の数と通知のために、状態が変わったことを tsunagi に知らせる（送るだけ）。
# 出力は Claude への入力や判断として扱われるため、何も出さない。tsunagi が止まっていても失敗にしない。
curl -s -o /dev/null -m 2 -X POST http://localhost:2791/api/hooks/hub \
  -H 'Content-Type: application/json' -d @- 2>/dev/null
exit 0
