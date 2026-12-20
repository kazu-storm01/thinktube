import { useId } from 'react';
import { useModal } from '../hooks/useModal';

interface Props {
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** confirm() の代わりに使う確認ダイアログ */
export default function ConfirmDialog({
  message,
  confirmLabel = '削除',
  danger = true,
  onConfirm,
  onCancel,
}: Props) {
  const modalRef = useModal(onCancel, { history: true });
  const titleId = useId();
  const descriptionId = useId();

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        ref={modalRef}
        className="modal confirm-dialog"
        onClick={e => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <h2 id={titleId} className="sr-only">操作の確認</h2>
        <p id={descriptionId} className="confirm-dialog-message">{message}</p>
        <div className="confirm-dialog-actions">
          <button type="button" className="btn-secondary" onClick={onCancel}>
            キャンセル
          </button>
          <button
            type="button"
            className={danger ? 'confirm-dialog-danger' : 'btn-primary'}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
