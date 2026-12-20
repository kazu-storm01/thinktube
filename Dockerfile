# ================================================================
# Stage 1: クライアントのビルド (Vite)
# ================================================================
FROM node:22-alpine AS client-build

WORKDIR /build/client
COPY client/package*.json ./
RUN npm ci

COPY client/ ./
# 本番では同一オリジンにサーバーがあるため /api を使用
ENV VITE_API_URL=/api
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}
RUN npm run build

# ================================================================
# Stage 2: サーバーのビルド (TypeScript → JavaScript)
# ================================================================
FROM node:22-alpine AS server-build

WORKDIR /build/server
COPY server/package*.json ./
RUN npm ci

COPY server/ ./
RUN npx tsc

# ================================================================
# Stage 3: 本番実行イメージ
# ================================================================
FROM node:22-alpine

# 起動時に /data の所有権を node へ移すため su-exec を使う
RUN apk add --no-cache su-exec

WORKDIR /app

# 本番依存パッケージのみインストール
COPY server/package*.json ./
RUN npm ci --omit=dev

# コンパイル済みサーバーコードをコピー
COPY --from=server-build /build/server/dist ./dist

# ビルド済みクライアントをコピー (サーバーが /api 以外を静的配信)
COPY --from=client-build /build/client/dist ./public

# データディレクトリ (SQLite DB 永続化用) を node 所有で用意
RUN mkdir -p /data && chown -R node:node /app /data

# 非root実行のための entrypoint（root で /data を chown→node に降格して本体実行）
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3003

ENV NODE_ENV=production
ENV PORT=3003

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/index.js"]
