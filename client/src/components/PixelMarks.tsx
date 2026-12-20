// ブランド内のピクセル装飾。システム絵文字は OS ごとに見た目が変わり、
// 無彩色+紫のトーンから浮くため、マスコットと同じパレットの SVG で置き換える。

const FILL: Record<string, string> = {
  P: '#7c6ff0', // 紫（マスコットの翼と同色）
  L: '#b7aef7', // 淡い紫
  G: '#6b7280', // グレー（マスコットの体と同色）
  B: '#eef0f4', // 淡いグレー
  K: '#f4a8c4', // ピンク（マスコットのチークと同色）
};

function pixelRects(map: string[], cell: number) {
  const rects: React.ReactNode[] = [];
  map.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (ch === '.') continue;
      rects.push(
        <rect key={`${r}-${c}`} x={c * cell} y={r * cell} width={cell} height={cell} fill={FILL[ch]} />,
      );
    }
  });
  return rects;
}

/** 連続記録の炎（🔥 の代替） */
const FLAME_MAP = [
  '..P..',
  '..PP.',
  '.PPP.',
  '.PLPP',
  'PPLLP',
  'PLLLP',
  '.PPP.',
];

export function PixelFlame({ size = 14 }: { size?: number }) {
  const cell = 10;
  return (
    <svg
      className="pixel-mark pixel-flame"
      width={size * (5 / 7)}
      height={size}
      viewBox={`0 0 ${5 * cell} ${7 * cell}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {pixelRects(FLAME_MAP, cell)}
    </svg>
  );
}

/** お祝いの紙吹雪（🎉 の代替）。中央から弾けた瞬間のスナップショット */
const CONFETTI_MAP = [
  '..P.....L..',
  'L...G......',
  '...........',
  '.G...P...P.',
  '......L....',
  '..L.....G..',
  'P....G....L',
  '...P.....P.',
  '.L....L....',
];

export function PixelConfetti({ size = 56 }: { size?: number }) {
  const cell = 10;
  return (
    <svg
      className="pixel-mark pixel-confetti"
      width={size}
      height={size * (9 / 11)}
      viewBox={`0 0 ${11 * cell} ${9 * cell}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {pixelRects(CONFETTI_MAP, cell)}
    </svg>
  );
}

/** ピクセルハート（SVG 内に置くグループ。マスコットのなでなで反応などで使う） */
const HEART_MAP = [
  '.K.K.',
  'KKKKK',
  '.KKK.',
  '..K..',
];

export function PixelHeart({ x = 0, y = 0, cell = 6, className }: {
  x?: number; y?: number; cell?: number; className?: string;
}) {
  return (
    <g className={className} transform={`translate(${x} ${y})`}>
      {pixelRects(HEART_MAP, cell)}
    </g>
  );
}
