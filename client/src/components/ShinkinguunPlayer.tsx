// プレイヤー用マスコット「シンキングーン」（ヘッドホンでノリノリ版）。
// ホーム版（翼パタパタ）とは別デザイン。左右はイヤーカップ、頭頂はバンドで一体の
// ヘッドホンを装着。羽ばたかず、体を左右に揺らして音にノる。アニメは App.css。
// 仕草・まばたき・夜の居眠り・お祝い・なでなで反応は useGuunBehavior が担う。
// v2: 目を縦長1×2に拡大（2×2は大きすぎたため縮小）、チーク追加、しっぽを独立レイヤー化（ふりふり用）。

import { useGuunBehavior } from '../hooks/useGuunBehavior';
import { PixelHeart } from './PixelMarks';

const CELL = 10;
const FX = 15; // 正面ビューを全体幅の中央に寄せるxオフセット
const FILL: Record<string, string> = {
  P: '#7c6ff0', // 紫（ヘッドホン・しっぽ・炎）
  L: '#b7aef7', // 淡い紫（炎の芯）
  G: '#6b7280', // グレー（体・足）
  D: '#1f2937', // 目
  K: '#f4a8c4', // チーク
  B: '#eef0f4', // お腹
};

// 頭頂バンド(row0)→側面(row1)→左右のイヤーカップ(row2〜5端) で一体のヘッドホン。
const MAP = [
  '..PPPPPPP..', // ヘッドバンド
  '.PGGGGGGGP.', // バンド端（側面）
  'PPGGGGGGGPP', // イヤーカップ
  'PPGDGGGDGPP', // カップ＋目
  'PPGDGGGDGPP', // カップ＋目
  '.PGKGGGKGP.', // カップ下端＋チーク
  '..GGGGGGG..',
  '..GGBBBGG..', // お腹
  '..GGBBBGG..',
  '...GG.GG...', // 足
  '.........PP', // しっぽ
];

// 横向き（右向き）ビュー。火を吹くときだけこちらに切り替わる（バンドは頭上に残る）。
const SIDE_MAP = [
  '...PPPPP...',
  '...GGGGG...',
  '..GGGGGGG..',
  '..GGGGDGG..',
  '..GGGGGGGG.',
  '..GGGGGGG..',
  '..GGBBBGG..',
  '..GGBBBGG..',
  '...GG.GG...',
  'PP.........',
];

const FIRE_CELL = 8;
const FIRE_X = 116;
const FIRE_Y = 26;
const FIRE_MAP = [
  '.PP..L',
  'PLLP.L',
  'PLLLPP',
  'PLLP.L',
  '.PP..L',
];

interface Px { x: number; y: number; fill: string; }

// 目としっぽを分離して、それぞれ独立に動かす。
const bodyCells: Px[] = [];
const eyeCells: Px[] = [];
const tailCells: Px[] = [];
MAP.forEach((row, r) => {
  for (let c = 0; c < row.length; c++) {
    const ch = row[c];
    if (ch === '.') continue;
    const px: Px = { x: c * CELL + FX, y: r * CELL, fill: FILL[ch] };
    if (ch === 'D') eyeCells.push(px);
    else if (ch === 'P' && r === 10) tailCells.push(px);
    else bodyCells.push(px);
  }
});

const sideCells: Px[] = [];
SIDE_MAP.forEach((row, r) => {
  for (let c = 0; c < row.length; c++) {
    const ch = row[c];
    if (ch === '.') continue;
    sideCells.push({ x: c * CELL + FX, y: r * CELL + CELL, fill: FILL[ch] });
  }
});

const fireCells: Px[] = [];
FIRE_MAP.forEach((row, r) => {
  for (let c = 0; c < row.length; c++) {
    const ch = row[c];
    if (ch === '.') continue;
    fireCells.push({ x: c * FIRE_CELL + FIRE_X, y: r * FIRE_CELL + FIRE_Y, fill: FILL[ch] });
  }
});

const toRect = (p: Px, i: number) => (
  <rect key={i} x={p.x} y={p.y} width={CELL} height={CELL} fill={p.fill} />
);

const toFireRect = (p: Px, i: number) => (
  <rect key={i} x={p.x} y={p.y} width={FIRE_CELL} height={FIRE_CELL} fill={p.fill} />
);

interface Props {
  /** 増えるとお祝いジャンプ（動画の視聴完了など） */
  celebrateKey?: number;
  /** 増えると火を吹く（特別な瞬間用。現状プレイヤーではなでなで3連続のみ） */
  fireKey?: number;
}

export default function ShinkinguunPlayer({ celebrateKey = 0, fireKey = 0 }: Props) {
  const { behaviorClass, dozing, happy, fireBreathing, blink, poke } = useGuunBehavior(celebrateKey, fireKey);

  return (
    <span
      className={`guun-player${behaviorClass}`}
      role="img"
      aria-label="マスコットのシンキングーン"
      onClick={e => { e.stopPropagation(); poke(); }}
    >
      <svg className="guun-psvg" viewBox="0 0 150 120" shapeRendering="crispEdges" aria-hidden="true">
        {fireBreathing ? (
          <g className="guun-side">
            {sideCells.map(toRect)}
            <g className="guun-flame">{fireCells.map(toFireRect)}</g>
          </g>
        ) : (
          <g className="guun-pfront">
            {bodyCells.map(toRect)}
            <g className="guun-tail">{tailCells.map(toRect)}</g>
            <g className={`guun-eyes${blink ? ' guun-blink' : ''}`}>{eyeCells.map(toRect)}</g>
          </g>
        )}
        {/* 音符（上へ昇ってフェード）。居眠り中はCSSで静かにする */}
        <text className="guun-note guun-note1" x="98" y="34">♪</text>
        <text className="guun-note guun-note2" x="120" y="46">♫</text>
        {dozing && (
          <g className="guun-zzz">
            <text className="guun-zzz1" x="108" y="34">z</text>
            <text className="guun-zzz2" x="120" y="22">Z</text>
          </g>
        )}
        {happy && (
          <g className="guun-hearts" aria-hidden="true">
            <PixelHeart className="guun-heart guun-heart1" x={100} y={8} />
            <PixelHeart className="guun-heart guun-heart2" x={120} y={22} cell={5} />
          </g>
        )}
      </svg>
    </span>
  );
}
