import { useState } from 'react';
import type { LearningStats } from '../api';
import { PlusMark } from './IconMarks';

const GOAL_KEY = 'weekly_video_goal';

function loadGoal(): number {
  const v = parseInt(localStorage.getItem(GOAL_KEY) ?? '', 10);
  return isNaN(v) || v <= 0 ? 0 : v;
}

interface Props {
  stats: LearningStats;
}

export default function StatsWidget({ stats }: Props) {
  const [goal, setGoal] = useState(loadGoal);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState('');

  if (stats.totalVideos === 0) return null;

  const watchedRate = stats.totalVideos > 0
    ? Math.round((stats.watchedCount / stats.totalVideos) * 100)
    : 0;

  const goalRate = goal > 0 ? Math.min(100, Math.round((stats.thisWeekWatched / goal) * 100)) : 0;

  const handleGoalSave = () => {
    const v = parseInt(goalInput, 10);
    if (!isNaN(v) && v > 0) {
      localStorage.setItem(GOAL_KEY, String(v));
      setGoal(v);
    } else if (goalInput === '' || v === 0) {
      localStorage.removeItem(GOAL_KEY);
      setGoal(0);
    }
    setEditingGoal(false);
  };

  return (
    <div className="stats-widget">
      <div className="stats-cards">
        <div className="stats-card">
          <span className="stats-card-value">{stats.totalVideos}</span>
          <span className="stats-card-label">登録動画</span>
        </div>
        <div className="stats-card stats-card--accent">
          <span className="stats-card-value">{stats.thisWeekWatched}</span>
          <span className="stats-card-label">今週完了</span>
        </div>
        <div className="stats-card stats-card--success">
          <span className="stats-card-value">{stats.watchedCount}</span>
          <span className="stats-card-label">視聴済み</span>
        </div>
        <div className="stats-card stats-card--streak">
          <span className="stats-card-value">
            {stats.streak > 0 ? stats.streak : '-'}
          </span>
          <span className="stats-card-label">
            {stats.streak > 0 ? '日連続' : 'ストリーク'}
          </span>
        </div>
      </div>

      <div className="stats-progress-row">
        <div className="stats-progress-bar-wrap">
          <div
            className="stats-progress-bar-fill"
            style={{ width: `${watchedRate}%` }}
            title={`視聴済み ${watchedRate}%`}
          />
        </div>
        <span className="stats-progress-label">
          {watchedRate}% 完了（{stats.watchedCount}/{stats.totalVideos}本）
        </span>
      </div>

      {/* 週間目標 */}
      <div className="stats-goal-row">
        {editingGoal ? (
          <div className="stats-goal-edit">
            <span className="stats-goal-edit-label">週目標</span>
            <input
              type="number"
              min="1"
              max="99"
              className="stats-goal-input"
              value={goalInput}
              onChange={e => setGoalInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleGoalSave(); if (e.key === 'Escape') setEditingGoal(false); }}
              autoFocus
              placeholder="本数"
              aria-label="1週間の目標本数"
            />
            <span className="stats-goal-unit">本/週</span>
            <button className="btn-primary stats-goal-save" onClick={handleGoalSave}>保存</button>
            <button className="btn-ghost stats-goal-cancel" onClick={() => setEditingGoal(false)}>キャンセル</button>
          </div>
        ) : goal > 0 ? (
          <div className="stats-goal-display">
            <div className="stats-goal-bar-wrap" title={`今週の目標: ${stats.thisWeekWatched}/${goal}本`}>
              <div className="stats-goal-bar-fill" style={{ width: `${goalRate}%` }} />
            </div>
            <span className="stats-goal-label">
              今週 {stats.thisWeekWatched}/{goal}本
              {goalRate >= 100 && <span className="stats-goal-achieved"> 達成！</span>}
            </span>
            <button
              className="stats-goal-edit-btn"
              onClick={() => { setGoalInput(String(goal)); setEditingGoal(true); }}
              title="目標を変更"
            >
              ✎
            </button>
          </div>
        ) : (
          <button
            className="stats-goal-set-btn"
            onClick={() => { setGoalInput(''); setEditingGoal(true); }}
          >
            <PlusMark size={18} /> 週間目標を設定
          </button>
        )}
      </div>
    </div>
  );
}
