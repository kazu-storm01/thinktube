import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  root: projectRoot,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'logo.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'ThinkTube',
        short_name: 'ThinkTube',
        description: 'YouTube学習をシンプルに管理するアプリ',
        theme_color: '#f7f7f8',
        background_color: '#f7f7f8',
        display: 'standalone',
        lang: 'ja',
        orientation: 'any',
        start_url: '/',
        // YouTubeアプリ等の共有シートから動画URLを受け取る（Android）
        share_target: {
          action: '/',
          method: 'GET',
          params: {
            title: 'shared_title',
            text: 'shared_text',
            url: 'shared_url',
          },
        },
        // ホーム画面アイコン長押しのショートカット
        shortcuts: [
          {
            name: '今日のキューを再生',
            url: '/?action=play-today',
            icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: '動画を追加',
            url: '/?action=add',
            icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      // 開発時はサービスワーカーを無効化する。
      // 有効にすると旧アプリがキャッシュから配信され続け、更新が反映されず白画面になる事故が起きた。
      devOptions: {
        enabled: false,
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico}'],
        // YouTubeサムネは SW でキャッシュしない。
        // SW がキャッシュ目的で fetch() すると CSP の connect-src で評価され、
        // img.youtube.com が connect-src に無いためブロックされてサムネが割れる事故が起きた
        // （<img> 直読みは img-src で許可されるので、SWを介さなければ正常に表示される）。
        // ブラウザのHTTPキャッシュが効くため、SWキャッシュを外しても実害はない。
      },
    }),
  ],
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
  },
})
