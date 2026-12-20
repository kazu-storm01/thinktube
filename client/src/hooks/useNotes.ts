import { useEffect, useRef, useState, useCallback } from 'react';
import type { VideoNote } from '../api';
import { getVideoNotes, addVideoNote, deleteVideoNote } from '../api';
import { useToast } from '../components/Toast';

export function useNotes(videoId: number) {
  const toast = useToast();
  const [notes, setNotes] = useState<VideoNote[]>([]);
  const [noteInput, setNoteInput] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  // 最新リクエストのみ反映する（videoId 切替時に古い応答が上書きするのを防ぐ）
  const reloadReqRef = useRef(0);
  const savePendingRef = useRef(false);

  const reload = useCallback(() => {
    // 流し聴き(youtube)モードの動画は負のID（DB未登録）。栞は存在しないので取得しない
    if (videoId <= 0) {
      setNotes([]);
      return;
    }
    const reqId = ++reloadReqRef.current;
    getVideoNotes(videoId)
      .then(data => { if (reqId === reloadReqRef.current) setNotes(data); })
      .catch(() => {
        // 取得失敗を握りつぶすと栞が消えたように見えるため通知（最新リクエストのみ）
        if (reqId === reloadReqRef.current) toast.error('栞を読み込めませんでした');
      });
  }, [videoId, toast]);

  useEffect(() => {
    reload();
  }, [reload]);

  const saveNote = async (timestampSeconds: number, content: string) => {
    const trimmed = content.trim();
    if (!trimmed || savePendingRef.current) return false;
    savePendingRef.current = true;
    setNoteSaving(true);
    try {
      const note = await addVideoNote(videoId, {
        timestamp_seconds: timestampSeconds,
        content: trimmed,
      });
      setNotes(prev => [...prev, note].sort((a, b) => a.timestamp_seconds - b.timestamp_seconds));
      return true;
    } catch {
      toast.error('栞を保存できませんでした。通信環境を確認してください');
      return false;
    } finally {
      savePendingRef.current = false;
      setNoteSaving(false);
    }
  };

  const handleAddNote = async (timestampSeconds: number) => {
    const saved = await saveNote(timestampSeconds, noteInput);
    if (!saved) return;
    setNoteInput('');
    setAddingNote(false);
  };

  const handleQuickNote = async (timestampSeconds: number, content: string) => (
    saveNote(timestampSeconds, content)
  );

  const handleDeleteNote = async (noteId: number) => {
    try {
      await deleteVideoNote(videoId, noteId);
      setNotes(prev => prev.filter(n => n.id !== noteId));
    } catch {
      toast.error('栞を削除できませんでした');
    }
  };

  const toggleAddingNote = () => {
    setAddingNote(v => !v);
    setNoteInput('');
  };

  return {
    notes,
    noteInput,
    setNoteInput,
    addingNote,
    noteSaving,
    handleAddNote,
    handleQuickNote,
    handleDeleteNote,
    toggleAddingNote,
    reload,
  };
}
