// マスコット「シンキングーン」（飛竜）。
// 正面を向いて立ち、翼をパタパタ羽ばたかせるビュー。アニメ定義は App.css。
// 仕草・まばたき・夜の居眠り・お祝い・なでなで反応は useGuunBehavior が担う。
// その場から移動はしない（歩行は過去に気が散るため撤回済み）。
// v2: 目を縦長1×2に拡大（2×2は大きすぎたため縮小）、チーク追加、しっぽを独立レイヤー化（ふりふり用）。

import { useGuunBehavior } from '../hooks/useGuunBehavior';
import { PixelHeart } from './PixelMarks';

const CELL = 10;
const FX = 15; // 正面ビューを全体幅の中央に寄せるxオフセット
const FILL: Record<string, string> = {
  P: '#7c6ff0', // 紫（翼・ツノ・しっぽ・炎）
  L: '#b7aef7', // 淡い紫（炎の芯）
  G: '#6b7280', // グレー（体・足）
  D: '#1f2937', // 目
  K: '#f4a8c4', // チーク
  B: '#eef0f4', // お腹
};

// 正面ビュー。縦長1×2の目・チーク・翼・お腹・足・しっぽ。
const FRONT_MAP = [
  '...P...P...',
  '..GGGGGGG..',
  '.PGGGGGGGP.',
  'PPGDGGGDGPP',
  'PPGDGGGDGPP',
  '.PGKGGGKGP.',
  '..GGGGGGG..',
  '..GGBBBGG..',
  '..GGBBBGG..',
  '...GG.GG...',
  '.........PP',
];

// 横向き（右向き）ビュー。火を吹くときだけこちらに切り替わる。
const SIDE_MAP = [
  '....P.P....',
  '...GGGGG...',
  '..GGGGGGG..',
  '..GGGGDGG..',
  '.PGGGGGGGG.',
  'PPGGGGGGG..',
  '.PGGBBBGG..',
  '..GGBBBGG..',
  '...GG.GG...',
  'PP.........',
];

// 口の前に出る炎（右向き）。セルを小さめにして勢いを出す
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

// 翼・目・しっぽを分離し、それぞれ独立に動かす。
const frontWings: Px[] = [];
const frontEyes: Px[] = [];
const frontTail: Px[] = [];
const frontStatics: Px[] = [];
FRONT_MAP.forEach((row, r) => {
  for (let c = 0; c < row.length; c++) {
    const ch = row[c];
    if (ch === '.') continue;
    const px: Px = { x: c * CELL + FX, y: r * CELL, fill: FILL[ch] };
    // 翼は本体の左右端（行2〜5）のみ。角は静止させる。
    const isWing = ch === 'P' && r >= 2 && r <= 5 && (c <= 1 || c >= 9);
    const isTail = ch === 'P' && r === 10;
    if (isWing) frontWings.push(px);
    else if (isTail) frontTail.push(px);
    else if (ch === 'D') frontEyes.push(px);
    else frontStatics.push(px);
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
  /** 増えるとお祝いジャンプ（視聴完了など） */
  celebrateKey?: number;
  /** 増えると火を吹く（streak更新などの特別な瞬間） */
  fireKey?: number;
}

export default function ShinkinguunMascot({ celebrateKey = 0, fireKey = 0 }: Props) {
  const { behaviorClass, dozing, happy, fireBreathing, blink, poke } = useGuunBehavior(celebrateKey, fireKey);

  return (
    <span
      className={`guun-mascot${behaviorClass}`}
      role="img"
      aria-label="マスコットのシンキングーン"
      // カレンダーの開閉ボタン内に置かれるため、なでなでは開閉に伝播させない
      onClick={e => { e.stopPropagation(); poke(); }}
    >
      <svg className="guun-svg" viewBox="0 0 150 120" shapeRendering="crispEdges" aria-hidden="true">
        {fireBreathing ? (
          <g className="guun-side">
            {sideCells.map(toRect)}
            <g className="guun-flame">{fireCells.map(toFireRect)}</g>
          </g>
        ) : (
          <g className="guun-front">
            <g className="guun-fwing guun-fwing-l">{frontWings.filter(w => w.x < 75).map(toRect)}</g>
            <g className="guun-fwing guun-fwing-r">{frontWings.filter(w => w.x >= 75).map(toRect)}</g>
            {frontStatics.map(toRect)}
            <g className="guun-tail">{frontTail.map(toRect)}</g>
            <g className={`guun-eyes${blink ? ' guun-blink' : ''}`}>{frontEyes.map(toRect)}</g>
          </g>
        )}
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
