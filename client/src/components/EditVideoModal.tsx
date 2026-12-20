import { useId, useState, useEffect } from 'react';
import { useModal } from '../hooks/useModal';
import { updateVideo, getErrorMessage, getAllTags } from '../api';
import type { Video, Status } from '../types';
import TagInput from './TagInput';
import { CloseMark } from './IconMarks';

interface Props {
  video: Video;
  onClose: () => void;
  onUpdated: () => void;
}

export default function EditVideoModal({ video, onClose, onUpdated }: Props) {
  const modalRef = useModal(onClose, { history: true });
  const [title, setTitle] = useState(video.title);
  const [category, setCategory] = useState(video.category || '');
  const [tags, setTags] = useState(video.tags || '');
  const [status, setStatus] = useState<Status>(video.status);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [allTags, setAllTags] = useState<string[]>([]);
  const titleId = useId();

  useEffect(() => { getAllTags().then(setAllTags).catch(() => { /* non-critical */ }); }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { setError('タイトルを入力してください'); return; }
    setLoading(true);
    try {
      const normalizedTags = tags.split(/[\s,]+/).map(t => t.trim()).filter(Boolean).join(', ');
      await updateVideo(video.id, { ...video, title: title.trim(), category, tags: normalizedTags, status });
      onUpdated();
      onClose();
    } catch (e: unknown) {
      setError(getErrorMessage(e, '更新できませんでした'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal edit-video-modal"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal-header">
          <h2 id={titleId}>動画を編集</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="閉じる"><CloseMark /></button>
        </div>
        <div className="thumbnail-preview">
          <img loading="lazy"
            src={video.thumbnail || `https://img.youtube.com/vi/${video.youtube_id}/mqdefault.jpg`}
            alt={video.title}
          />
        </div>
        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label>
              タイトル
              <input
                type="text"
                value={title}
                onChange={e => setTitle(e.target.value)}
                autoFocus
              />
            </label>
          </div>
          <div className="form-group">
            <label>
              カテゴリ
              <input
                type="text"
                placeholder="例: React, TypeScript, 数学"
                value={category}
                onChange={e => setCategory(e.target.value)}
              />
            </label>
          </div>
          <div className="form-group">
            <span className="form-label">タグ</span>
            <TagInput value={tags} onChange={setTags} suggestions={allTags} ariaLabel="タグ" />
          </div>
          <div className="form-group">
            <label>
              ステータス
              <select value={status} onChange={e => setStatus(e.target.value as Status)}>
                <option value="unwatched">未視聴</option>
                <option value="watching">視聴中</option>
                <option value="watched">視聴済</option>
              </select>
            </label>
          </div>
          {error && <p className="error-msg">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>キャンセル</button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? '保存中...' : '保存'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
