import { useCallback, useEffect, useRef, useState } from 'react';

// マスコット共通の行動エンジン。
// - 数秒ごとに仕草（ぴょん/きょろきょろ/バタバタ/クルッ/ふりふり/伸び/ぶるぶる等）を抽選して再生
// - まばたきは別リズムで打つ（非同期の重なりが生きてる感を作る）
// - 夜（21時〜5時）は「あくび」が加わり、あくびの後はときどきそのまま居眠りする
// - 朝（5時〜9時）は「伸び」が出やすくなる
// - celebrateKey が増えると割り込みで「お祝いジャンプ」、fireKey が増えると「火吹き」を再生する
// - なでなで（poke）は3回連続で火吹きになる隠し反応つき
// prefers-reduced-motion ではエンジン自体を起動しない。

interface Behavior { name: string; ms: number; weight: number; }

const DAY_BEHAVIORS: Behavior[] = [
  { name: 'hop', ms: 700, weight: 3 },
  { name: 'look-l', ms: 1100, weight: 2 },
  { name: 'look-r', ms: 1100, weight: 2 },
  { name: 'flutter', ms: 900, weight: 3 },
  { name: 'twirl', ms: 700, weight: 1 },
  { name: 'wag', ms: 1100, weight: 3 },
  { name: 'tilt', ms: 900, weight: 2 },
  { name: 'stretch', ms: 1100, weight: 1 },
  { name: 'shake', ms: 500, weight: 2 },
];
const MORNING_EXTRA: Behavior[] = [
  { name: 'stretch', ms: 1100, weight: 3 },
];
const NIGHT_EXTRA: Behavior[] = [
  { name: 'yawn', ms: 1400, weight: 3 },
];
const DOZE_MS = 3200;
const CELEBRATE_MS = 1300;
const HAPPY_MS = 1100;
const FIRE_MS = 1500;
/** なでなでをこの間隔内に3回連続すると火を吹く（隠し反応） */
const POKE_COMBO_WINDOW_MS = 4000;
const POKE_COMBO_COUNT = 3;
const DOZE_AFTER_YAWN_RATE = 0.45;

function isNight(): boolean {
  const h = new Date().getHours();
  return h >= 21 || h < 5;
}

function isMorning(): boolean {
  const h = new Date().getHours();
  return h >= 5 && h < 9;
}

function pick(table: Behavior[]): Behavior {
  const total = table.reduce((n, b) => n + b.weight, 0);
  let roll = Math.random() * total;
  for (const b of table) {
    roll -= b.weight;
    if (roll <= 0) return b;
  }
  return table[0];
}

export function useGuunBehavior(celebrateKey = 0, fireKey = 0) {
  const [behavior, setBehavior] = useState('');
  const [blink, setBlink] = useState(false);
  const celebratingRef = useRef(false);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let alive = true;
    const timers: number[] = [];
    const after = (ms: number, fn: () => void) => {
      timers.push(window.setTimeout(() => { if (alive) fn(); }, ms));
    };

    // 3〜7秒ごとに仕草を1つ抽選して再生（お祝い中はスキップして再スケジュール）
    const behaviorLoop = () => {
      after(3000 + Math.random() * 4000, () => {
        if (celebratingRef.current) {
          behaviorLoop();
          return;
        }
        const table = isNight()
          ? [...DAY_BEHAVIORS, ...NIGHT_EXTRA]
          : isMorning()
            ? [...DAY_BEHAVIORS, ...MORNING_EXTRA]
            : DAY_BEHAVIORS;
        const b = pick(table);
        setBehavior(b.name);
        after(b.ms, () => {
          if (celebratingRef.current) {
            behaviorLoop();
            return;
          }
          // あくびのあと、ときどきそのまま居眠りに落ちる
          if (b.name === 'yawn' && Math.random() < DOZE_AFTER_YAWN_RATE) {
            setBehavior('doze');
            after(DOZE_MS, () => {
              if (!celebratingRef.current) setBehavior('');
              behaviorLoop();
            });
            return;
          }
          setBehavior('');
          behaviorLoop();
        });
      });
    };
    // まばたきは別リズム（2〜6秒ごと・140ms）
    const blinkLoop = () => {
      after(2000 + Math.random() * 4000, () => {
        setBlink(true);
        after(140, () => {
          setBlink(false);
          blinkLoop();
        });
      });
    };

    behaviorLoop();
    blinkLoop();
    return () => {
      alive = false;
      timers.forEach(t => window.clearTimeout(t));
    };
  }, []);

  // なでなで反応: タップで割り込み再生（ぴょん+ハート）。連打は最後のタップで上書き
  const pokeTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pokeTimerRef.current), []);
  const pokeComboRef = useRef({ count: 0, lastAt: 0 });
  const poke = useCallback(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const now = Date.now();
    const combo = pokeComboRef.current;
    combo.count = now - combo.lastAt < POKE_COMBO_WINDOW_MS ? combo.count + 1 : 1;
    combo.lastAt = now;

    window.clearTimeout(pokeTimerRef.current);
    celebratingRef.current = true;
    const isCombo = combo.count >= POKE_COMBO_COUNT;
    if (isCombo) combo.count = 0;
    setBehavior(isCombo ? 'fire' : 'happy');
    pokeTimerRef.current = window.setTimeout(() => {
      celebratingRef.current = false;
      setBehavior('');
    }, isCombo ? FIRE_MS : HAPPY_MS);
  }, []);

  // 火吹き（streak更新などの特別な瞬間に割り込みで再生）
  useEffect(() => {
    if (!fireKey) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    celebratingRef.current = true;
    setBehavior('fire');
    const t = window.setTimeout(() => {
      celebratingRef.current = false;
      setBehavior('');
    }, FIRE_MS);
    return () => window.clearTimeout(t);
  }, [fireKey]);

  // お祝いジャンプ（動画視聴完了などから割り込みで再生）
  useEffect(() => {
    if (!celebrateKey) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    celebratingRef.current = true;
    setBehavior('celebrate');
    const t = window.setTimeout(() => {
      celebratingRef.current = false;
      setBehavior('');
    }, CELEBRATE_MS);
    return () => window.clearTimeout(t);
  }, [celebrateKey]);

  return {
    /** ルート要素へ付け足すクラス（例: " guun-do-hop"）。無行動時は空文字 */
    behaviorClass: behavior ? ` guun-do-${behavior}` : '',
    dozing: behavior === 'doze',
    happy: behavior === 'happy',
    fireBreathing: behavior === 'fire',
    blink,
    poke,
  };
}
