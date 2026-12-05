/**
 * tsunagi のロゴ（icon.png）を SVG にトレースしたもの。座標は icon.png（1024×1024）の px。
 *
 * ロゴは繋がっていない 2 本のリボンでできている:
 * - 紫（RIBBON_PURPLE）: 左の脚（左下向きの矢印）→ 右上がりの帯 → 右のループ → 下中央の切れ目
 * - 青（RIBBON_BLUE）: 上中央の切れ目 → 左のループ → 右上がりの帯 → 右の脚（右上向きの矢印）
 *
 * アニメーションは紫の矢印から青の矢印まで 1 本の経路（ROUTE_*）として描く。
 * 経路の太線をリボンの形で切り抜くので、輪郭は常にロゴのまま。
 * 切れ目どうしの間（ROUTE_BEHIND）は帯の裏側を通り、帯の隙間でだけ見える。
 */

export const VIEW_BOX = '118 234 790 512';

export const RIBBON_BLUE =
  'M495 322 L465 281 Q432 240 380 248 L175 343 Q128 364 128 412 L128 560 Q128 608 165 630 L355 722 Q400 742 440 728 Q458 720 470 705 L600 535 L645 590 L645 378 L425 650 Q412 660 400 654 L215 565 L215 410 L385 324 Q395 318 400 326 L447 388 Z';

export const RIBBON_PURPLE =
  'M578 598 L625 660 Q630 668 640 662 L808 562 L808 405 L650 328 Q640 322 632 332 L420 608 Q405 625 385 610 L378 600 L378 392 L427 460 L560 280 Q590 240 647 244 L853 338 Q897 360 897 410 L897 560 Q897 608 857 630 L645 738 Q593 746 560 705 L530 664 Z';

/** 紫の矢印（左の脚）。経路の始点で現れる */
export const HEAD_START = 'M400 385 L403 630';
/** 紫のリボン: 左の脚 → 右のループ → 下中央の切れ目 */
export const ROUTE_PURPLE =
  'M410 566 L600 300 Q620 276 650 290 L835 378 Q852 386 852 410 L852 560 Q852 584 835 592 L635 688 Q605 702 585 676 L554 631';
/** 帯の裏側: 下中央の切れ目 → 上中央の切れ目 */
export const ROUTE_BEHIND = 'M554 631 C504 569 521 417 471 355';
/** 青のリボン: 上中央の切れ目 → 左のループ → 右の脚 */
export const ROUTE_BLUE =
  'M471 355 L420 290 Q405 272 380 284 L190 375 Q170 385 170 410 L170 560 Q170 585 190 595 L405 696 Q430 707 445 688 L669 368';
/** 青の矢印（右の脚）。経路の終点で現れる */
export const HEAD_END = 'M623 430 L623 596';

/**
 * 各経路の長さ（pathLength に指定する）。CSS の stroke-dashoffset もこの単位で計算する。
 * 値を変えたら tsunagi-mark.module.css の数値も合わせる
 */
export const LENGTH_PURPLE = 1147;
export const LENGTH_BEHIND = 291;
export const LENGTH_BLUE = 1246;
/** 経路全体の長さ（= 1147 + 291 + 1246） */
export const ROUTE_LENGTH = LENGTH_PURPLE + LENGTH_BEHIND + LENGTH_BLUE;

/** 裏側を通る区間で、帯の隙間に見える光の長さ */
export const BEHIND_GLIMPSE = 60;

/**
 * 完了アニメーション（pass）の dash パターン。全体を描いた状態から、始点から消しつつ
 * 次の 1 本が追いかけて描かれ、終わると再び全体を描いた状態に戻る。
 * - PASS_MARGIN: 両端の矢印が確実に覆われるよう、全長の前後に足す余白
 * - PASS_DASH: 描かれている 1 本の長さ
 * - PASS_GAP: 消える位置と、次に描かれる位置の間隔（経路の約 45%）
 */
export const PASS_MARGIN = 40;
export const PASS_DASH = ROUTE_LENGTH + PASS_MARGIN * 2;
export const PASS_GAP = 1208;
