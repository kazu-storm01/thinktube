import { useState } from 'react';
import { useModal } from '../hooks/useModal';
import { markWelcomeDone } from '../utils/welcomeState';
import { BookmarkMark, PlayMark, PlusMark } from './IconMarks';

const STEPS = [
  {
    icon: <PlusMark size={40} />,
    title: '動画を追加しよう',
    body: 'YouTube の URL やキーワードから動画を探し、まず「今日のキューに追加」します。',
    cta: '次へ',
  },
  {
    icon: <PlayMark size={40} />,
    title: '今日のキューから再生',
    body: '今日見る動画だけをまとめて再生できます。再生中は「要約・クイズ」で振り返りもできます。',
    cta: '次へ',
  },
  {
    icon: <BookmarkMark size={40} />,
    title: '栞であとから振り返る',
    body: '残したい位置で「栞を挟む」を押すと、栞タブからその場面へすぐ戻れます。見ずに放置した動画はホームに「亡霊」として現れ、観るか供養できます。',
    cta: '動画を追加する',
  },
];

interface Props {
  onComplete: () => void;
  onDismiss: () => void;
  username: string;
}

export default function WelcomeGuide({ onComplete, onDismiss, username }: Props) {
  const [step, setStep] = useState(0);
  const modalRef = useModal(onDismiss, { history: true });

  function complete() {
    markWelcomeDone(username);
    onComplete();
  }

  function skip() {
    markWelcomeDone(username);
    onDismiss();
  }

  const handleNext = () => {
    if (step < STEPS.length - 1) {
      setStep(s => s + 1);
    } else {
      complete();
    }
  };

  const current = STEPS[step];

  return (
    <div className="modal-overlay" onClick={onDismiss}>
      <div
        ref={modalRef}
        className="modal welcome-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        <div className="welcome-step-indicator">
          {STEPS.map((_, i) => (
            <span key={i} className={`welcome-dot${i === step ? ' active' : ''}`} />
          ))}
        </div>

        <div className="welcome-icon">{current.icon}</div>
        <h2 id="welcome-title" className="welcome-title">{current.title}</h2>
        <p className="welcome-body">{current.body}</p>

        <div className="welcome-actions">
          <button className="btn-primary welcome-cta" onClick={handleNext}>
            {current.cta}
          </button>
          <button className="btn-ghost welcome-skip" onClick={skip}>
            スキップ
          </button>
        </div>
      </div>
    </div>
  );
}
