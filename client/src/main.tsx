import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/global.css'
import './index.css'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'
// beforeinstallprompt を取りこぼさないよう、最優先でリスナーを登録する
import './pwaInstall'

// Google OAuth ポップアップからのコールバック処理
// ログイン: /#state=KEY&oauth_code=CODE&google_user=NAME
// 連携:    /#state=link:KEY:NONCE&google_linked=true&google_user=NAME
const pendingKey = localStorage.getItem('google_oauth_pending')
const hashParams = new URLSearchParams(window.location.hash.slice(1))
let callbackState = hashParams.get('state') ?? ''
// link フローの state は "link:stateKey:nonce" → stateKey を取り出す
if (callbackState.startsWith('link:')) {
  callbackState = callbackState.split(':')[1] ?? ''
}
const oauthCode    = hashParams.get('oauth_code')
const googleToken  = hashParams.get('google_token')
const googleUser   = hashParams.get('google_user')
const googleLinked = hashParams.get('google_linked')
const oauthError   = hashParams.get('error')

if (pendingKey && callbackState && pendingKey === callbackState) {
  const stored = googleLinked === 'true' && googleUser
    ? JSON.stringify({ linked: true, username: googleUser })
    : (oauthCode && googleUser)
      ? JSON.stringify({ code: oauthCode, username: googleUser })
      : (googleToken && googleUser)
      ? JSON.stringify({ token: googleToken, username: googleUser })
      : oauthError
        ? JSON.stringify({ error: oauthError })
        : '' // キャンセル
  localStorage.setItem(pendingKey, stored)
  localStorage.removeItem('google_oauth_pending')
  // BroadcastChannel でメインウィンドウに即時通知（COOP対策）
  try {
    const bc = new BroadcastChannel('google_oauth_channel')
    bc.postMessage({ stateKey: pendingKey, stored })
    setTimeout(() => bc.close(), 2000)
  } catch { /* BroadcastChannel未対応環境はlocalStorageポーリングで対応 */ }
  history.replaceState(null, '', '/')
  window.close()
  document.getElementById('root')!.innerHTML =
    '<p style="font-family:sans-serif;text-align:center;margin-top:120px;color:#555">ログイン処理が完了しました。<br>このウィンドウを閉じてください。</p>'
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  )
}
