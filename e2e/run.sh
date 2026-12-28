#!/usr/bin/env bash
# 本番用の compose を使い捨ての環境で起動し、E2E テストを走らせて片付ける。
# usage: npm run e2e [-- Playwright の引数]
#   KEEP=1 を付けると、終わっても環境を残す（http://localhost:18580 と :18581 で見られる）
set -euo pipefail
cd "$(dirname "$0")/.."

dc() { docker compose -f deploy/vision/compose.yml -f e2e/compose.e2e.yml "$@"; }

finish() {
  status=$?
  mkdir -p e2e/test-results
  dc logs --no-color --timestamps >e2e/test-results/compose.log 2>&1 || true
  if [ "$status" -ne 0 ]; then
    echo "--- 失敗しました。各サービスのログの終わり（全部は e2e/test-results/compose.log）"
    dc logs --no-color --tail 40 || true
  fi
  [ "${KEEP:-}" = 1 ] || dc down --volumes >/dev/null 2>&1 || true
  exit "$status"
}
trap finish EXIT

# 前の回のデータが残っていると結果が変わるので、いつも空のデータベースから始める
dc down --volumes >/dev/null 2>&1 || true
# python-service の起動を速くするためのキャッシュ。データは入らないので、片付けずに使い回す
docker volume create idobata-e2e-numba-cache >/dev/null
dc up --build --detach --wait --quiet-pull
npx playwright test --config e2e "$@"
