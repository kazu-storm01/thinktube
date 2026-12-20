import { useModal } from '../hooks/useModal';
import { CloseMark } from './IconMarks';

interface Props {
  onClose: () => void;
}

const APP_SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: '?', desc: 'このショートカット一覧を開く' },
  { keys: 'Tab', desc: 'タブ（学習 / チャンネル / 栞）を切り替え' },
];

const PLAYER_SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: 'Space / K', desc: '再生・一時停止' },
  { keys: '← / J', desc: '10 秒戻る（Shift で 30 秒）' },
  { keys: '→ / L', desc: '10 秒進む（Shift で 30 秒）' },
  { keys: '↑ / ↓', desc: '音量 ±10%' },
  { keys: 'M', desc: 'ミュート切り替え' },
  { keys: 'N / P', desc: '次の動画 / 前の動画（リスト再生時）' },
  { keys: '0〜9', desc: '動画の 0%〜90% の位置へジャンプ' },
  { keys: 'Esc', desc: 'パネルを閉じる / プレーヤーを閉じる' },
];

export default function ShortcutsModal({ onClose }: Props) {
  const modalRef = useModal(onClose, { history: true });

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal shortcuts-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="shortcuts-title">キーボードショートカット</h2>
          <button className="modal-close" onClick={onClose} aria-label="閉じる"><CloseMark /></button>
        </div>
        <div className="shortcuts-body">
          <section>
            <h3 className="shortcuts-section-title">アプリ全体</h3>
            <table className="shortcuts-table">
              <tbody>
                {APP_SHORTCUTS.map(row => (
                  <tr key={row.keys}>
                    <th scope="row"><kbd>{row.keys}</kbd></th>
                    <td>{row.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section>
            <h3 className="shortcuts-section-title">動画プレーヤー内</h3>
            <p className="shortcuts-note">
              YouTube 再生枠内をクリックするとフォーカスが移動し、下記の一部が効かなくなります。<br />
              その場合は枠外を一度クリックしてから操作してください。
            </p>
            <table className="shortcuts-table">
              <tbody>
                {PLAYER_SHORTCUTS.map(row => (
                  <tr key={row.keys}>
                    <th scope="row"><kbd>{row.keys}</kbd></th>
                    <td>{row.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </div>
  );
}
