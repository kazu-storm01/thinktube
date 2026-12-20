#!/usr/bin/env bash
# SessionStart フック: client / server の依存を用意する。
# web/リモート環境は毎回まっさらなため、node_modules が無ければ npm ci を実行する。
# 失敗してもセッションは止めない（exit 0）。出力は会話の初期コンテキストに渡る。
set -u

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

install_if_needed() {
  local dir="$1"
  if [ ! -f "$repo_root/$dir/package.json" ]; then
    return
  fi
  if [ -d "$repo_root/$dir/node_modules" ]; then
    echo "[setup] $dir: node_modules あり（スキップ）"
    return
  fi
  echo "[setup] $dir: npm ci 実行中..."
  if (cd "$repo_root/$dir" && npm ci >/dev/null 2>&1); then
    echo "[setup] $dir: 依存インストール完了"
  else
    echo "[setup] $dir: npm ci に失敗。手動で 'cd $dir && npm install' を実行してください"
  fi
}

install_if_needed client
install_if_needed server

exit 0
