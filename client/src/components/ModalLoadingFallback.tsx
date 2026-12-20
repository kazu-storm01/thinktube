import { useModal } from '../hooks/useModal';

interface Props {
  onClose: () => void;
  history?: boolean;
}

export default function ModalLoadingFallback({ onClose, history = false }: Props) {
  const modalRef = useModal(onClose, { initialFocus: 'container', history });

  return (
    <div className="modal-overlay modal-loading-overlay">
      <div
        ref={modalRef}
        className="modal-loading"
        role="dialog"
        aria-modal="true"
        aria-label="読み込み中"
        tabIndex={-1}
      >
        <span role="status" aria-live="polite">読み込み中…</span>
      </div>
    </div>
  );
}
