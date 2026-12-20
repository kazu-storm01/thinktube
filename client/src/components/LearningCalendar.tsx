import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { PixelFlame } from './PixelMarks';
import type { LearningStats } from '../api';
import ShinkinguunMascot from './ShinkinguunMascot';

// 直近12週間の学習カレンダー（ヒートマップ）＋ひとことナッジ。
// 「学習日」は streak と同じ基準（再生済み動画の updated_at の日付）。

const WEEKS = 12;

function localDateKey(date: Date): string {
  return date.toLocaleDateString('sv-SE'); // YYYY-MM-DD（ローカル）
}

interface Cell {
  date: string;
  count: number;
  future: boolean;
}

// 日曜始まりの週カラムになるよう、今週の土曜から WEEKS*7 日ぶんを古い順に並べる。
function buildCells(counts: Map<string, number>): Cell[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = new Date(today);
  end.setDate(end.getDate() + (6 - today.getDay())); // 今週の土曜
  const total = WEEKS * 7;
  const cells: Cell[] = [];
  for (let i = total - 1; i >= 0; i--) {
    const d = new Date(end);
    d.setDate(end.getDate() - i);
    cells.push({ date: localDateKey(d), count: counts.get(localDateKey(d)) ?? 0, future: d > today });
  }
  return cells;
}

function level(count: number): number {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 5) return 3;
  return 4;
}

interface Props {
  stats: LearningStats;
}

export default function LearningCalendar({ stats }: Props) {
  // 視聴完了はお祝いジャンプ、streak更新は火吹きでマスコットに祝わせる（初回表示では祝わない）
  const [celebrateKey, setCelebrateKey] = useState(0);
  const [fireKey, setFireKey] = useState(0);
  // 既定は「N日連続」の1行だけ。ヒートマップはタップで展開（情報量を絞る）
  const [open, setOpen] = useState(false);
  const prevStatsRef = useRef<{ watched: number; streak: number } | null>(null);
  useEffect(() => {
    const prev = prevStatsRef.current;
    prevStatsRef.current = { watched: stats.watchedCount, streak: stats.streak };
    if (!prev) return;
    if (stats.streak > prev.streak) {
      setFireKey(k => k + 1);
    } else if (stats.watchedCount > prev.watched) {
      setCelebrateKey(k => k + 1);
    }
  }, [stats.watchedCount, stats.streak]);

  if (stats.totalVideos === 0) return null;

  const counts = new Map((stats.heatmap ?? []).map(d => [d.day, d.count]));
  const cells = buildCells(counts);
  const studiedToday = (counts.get(localDateKey(new Date())) ?? 0) > 0;
  const streak = stats.streak;

  let nudge: ReactNode;
  if (studiedToday) {
    nudge = streak > 1
      ? <><PixelFlame size={13} /> {streak}日連続 今日も学習中</>
      : '今日も学習中です';
  } else if (streak > 0) {
    nudge = `連続${streak}日 今日の1本で記録を伸ばそう`;
  } else {
    nudge = '今日の1本から始めよう';
  }

  return (
    <div className="learning-cal">
      <button
        type="button"
        className="learning-cal-head learning-cal-toggle"
        aria-expanded={open}
        aria-controls="learning-cal-detail"
        onClick={() => setOpen(o => !o)}
        title={open ? 'カレンダーを閉じる' : 'カレンダーを開く'}
      >
        <p
          key={celebrateKey}
          className={`learning-cal-nudge${celebrateKey > 0 ? ' learning-cal-nudge--pop' : ''}`}
        >{nudge}</p>
        <ShinkinguunMascot celebrateKey={celebrateKey} fireKey={fireKey} />
      </button>
      <div id="learning-cal-detail" hidden={!open}>
      <div className="learning-cal-grid" role="img" aria-label={`直近${WEEKS}週間の学習カレンダー。1マスが1日で、色が濃いほどその日の学習量が多い`}>
        {cells.map(cell => (
          <span
            key={cell.date}
            className={`learning-cal-cell${cell.future ? ' future' : ` lv${level(cell.count)}`}`}
            title={cell.future ? '' : `${cell.date} ${cell.count}本`}
          />
        ))}
      </div>
      <div className="learning-cal-foot">
        <span className="learning-cal-hint">学習の記録 · 1マス＝1日 · 右ほど最近</span>
        <span className="learning-cal-legend" aria-hidden="true">
          少
          <i className="lv0" />
          <i className="lv1" />
          <i className="lv2" />
          <i className="lv3" />
          <i className="lv4" />
          多
        </span>
      </div>
      </div>
    </div>
  );
}
