import { useEffect, useId, useState, type CSSProperties, type FormEvent } from 'react';
import { getErrorMessage, updateCurrentUser } from '../api';
import {
  getInstallPrompt,
  isInstalled,
  isStandalone,
  clearInstallPrompt,
  subscribeInstallPrompt,
} from '../pwaInstall';
import { PLAYBACK_RATES, loadPreferredRate, savePreferredRate } from './player/playerHelpers';
import { useModal } from '../hooks/useModal';
import type { ThemeMode } from '../hooks/useTheme';
import { CloseMark } from './IconMarks';
import UserAvatar from './UserAvatar';
import { AVATAR_COLORS, AVATAR_STYLES, type AvatarColorPref, type AvatarStyle } from './avatarConfig';

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: 'system', label: '自動' },
  { value: 'light', label: 'ライト' },
  { value: 'dark', label: 'ダーク' },
];

interface Props {
  username: string;
  displayName: string;
  themeMode: ThemeMode;
  avatarStyle: AvatarStyle;
  avatarColor: AvatarColorPref;
  onThemeChange: (mode: ThemeMode) => void;
  onAvatarStyleChange: (style: AvatarStyle) => void;
  onAvatarColorChange: (color: AvatarColorPref) => void;
  onDisplayNameChange: (displayName: string) => void;
  onClose: () => void;
  onSaved: () => void;
}

export default function UserSettingsModal({
  username,
  displayName,
  themeMode,
  avatarStyle,
  avatarColor,
  onThemeChange,
  onAvatarStyleChange,
  onAvatarColorChange,
  onDisplayNameChange,
  onClose,
  onSaved,
}: Props) {
  const titleId = useId();
  const modalRef = useModal(onClose, { history: true });
  const [nameDraft, setNameDraft] = useState(displayName);
  const [themeDraft, setThemeDraft] = useState(themeMode);
  const [styleDraft, setStyleDraft] = useState<AvatarStyle>(avatarStyle);
  const [colorDraft, setColorDraft] = useState<AvatarColorPref>(avatarColor);
  const [rateDraft, setRateDraft] = useState(loadPreferredRate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [canInstall, setCanInstall] = useState(false);
  const [installed, setInstalled] = useState(() => isStandalone());

  // インストール可否を監視（beforeinstallprompt は起動時に pwaInstall が退避済み）
  useEffect(() => {
    if (isStandalone()) {
      setInstalled(true);
      return;
    }
    const sync = () => {
      if (isInstalled()) {
        setInstalled(true);
        setCanInstall(false);
        return;
      }
      setCanInstall(!!getInstallPrompt());
    };
    sync();
    return subscribeInstallPrompt(sync);
  }, []);

  const handleInstall = async () => {
    const promptEvent = getInstallPrompt();
    if (!promptEvent) return;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      // バナーと同じキーで「追加済み」を記録し、以後は案内しない
      localStorage.setItem('pwa_install_dismissed', 'installed');
      setInstalled(true);
    }
    clearInstallPrompt();
    setCanInstall(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const nextName = nameDraft.trim();
    if (!nextName) {
      setError('表示名を入力してください');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const updated = await updateCurrentUser(nextName);
      onDisplayNameChange(updated.displayName);
      onThemeChange(themeDraft);
      onAvatarStyleChange(styleDraft);
      onAvatarColorChange(colorDraft);
      savePreferredRate(rateDraft);
      onSaved();
      onClose();
    } catch (cause: unknown) {
      setError(getErrorMessage(cause, '設定を保存できませんでした'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay settings-overlay" onMouseDown={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div
        ref={modalRef}
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="settings-modal-header">
          <div>
            <h2 id={titleId}>設定</h2>
            <p>プロフィールと再生環境</p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="設定を閉じる">
            <CloseMark />
          </button>
        </header>

        <form onSubmit={submit} className="settings-form">
          <section className="settings-section" aria-labelledby={`${titleId}-profile`}>
            <h3 id={`${titleId}-profile`}>プロフィール</h3>
            <div className="settings-profile-preview">
              <UserAvatar
                name={nameDraft || displayName}
                seed={username}
                size="lg"
                variant={styleDraft}
                color={colorDraft}
              />
              <div>
                <strong>{nameDraft.trim() || displayName}</strong>
                <span>@{username}</span>
              </div>
            </div>
            <label className="settings-field">
              <span>表示名</span>
              <input
                value={nameDraft}
                onChange={event => setNameDraft(event.target.value)}
                maxLength={30}
                autoComplete="name"
              />
              <small>ログイン用ユーザー名は変更されません</small>
            </label>

            <fieldset className="settings-choice settings-avatar">
              <legend>アイコンの形</legend>
              <div className="settings-avatar-styles">
                {AVATAR_STYLES.map(style => (
                  <button
                    key={style.id}
                    type="button"
                    className={`settings-avatar-style${styleDraft === style.id ? ' active' : ''}`}
                    aria-pressed={styleDraft === style.id}
                    onClick={() => setStyleDraft(style.id)}
                  >
                    <UserAvatar
                      name={nameDraft || displayName}
                      seed={username}
                      size="md"
                      variant={style.id}
                      color={colorDraft}
                    />
                    <span>{style.label}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="settings-choice settings-avatar">
              <legend>アイコンの色</legend>
              <div className="settings-avatar-colors">
                <button
                  type="button"
                  className={`settings-avatar-color settings-avatar-color--auto${colorDraft === 'auto' ? ' active' : ''}`}
                  aria-pressed={colorDraft === 'auto'}
                  onClick={() => setColorDraft('auto')}
                >
                  自動
                </button>
                {AVATAR_COLORS.map(color => (
                  <button
                    key={color}
                    type="button"
                    className={`settings-avatar-color${colorDraft === color ? ' active' : ''}`}
                    style={{ '--swatch': color } as CSSProperties}
                    aria-pressed={colorDraft === color}
                    aria-label={`色 ${color}`}
                    onClick={() => setColorDraft(color)}
                  />
                ))}
              </div>
            </fieldset>
          </section>

          <section className="settings-section" aria-labelledby={`${titleId}-appearance`}>
            <h3 id={`${titleId}-appearance`}>表示</h3>
            <fieldset className="settings-choice">
              <legend>テーマ</legend>
              <div>
                {THEME_OPTIONS.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    className={themeDraft === option.value ? 'active' : ''}
                    aria-pressed={themeDraft === option.value}
                    onClick={() => setThemeDraft(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>
          </section>

          <section className="settings-section" aria-labelledby={`${titleId}-playback`}>
            <h3 id={`${titleId}-playback`}>再生</h3>
            <label className="settings-field">
              <span>標準再生速度</span>
              <select value={rateDraft} onChange={event => setRateDraft(Number(event.target.value))}>
                {PLAYBACK_RATES.map(rate => (
                  <option key={rate} value={rate}>{rate === 1 ? '等倍' : `${rate}x`}</option>
                ))}
              </select>
            </label>
          </section>

          <section className="settings-section" aria-labelledby={`${titleId}-app`}>
            <h3 id={`${titleId}-app`}>アプリ</h3>
            {installed ? (
              <p className="settings-hint">ホーム画面に追加済みです。</p>
            ) : canInstall ? (
              <button type="button" className="btn-secondary" onClick={handleInstall}>
                ホーム画面に追加
              </button>
            ) : (
              <p className="settings-hint">
                ブラウザのメニューから「ホーム画面に追加」を選ぶと、アプリのように使えます。
              </p>
            )}
          </section>

          {error && <p className="settings-error" role="alert">{error}</p>}

          <footer className="settings-actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
              キャンセル
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
