#!/usr/bin/env bash
# 前の版で作ったデータ（data/ の版ごとのフォルダ）を今の版で開き、更新テストを走らせて片付ける。
# usage: npm run e2e:upgrade [-- 版...]   例: npm run e2e:upgrade -- v2.0.0（省くと、すべての版を並べて）
#   KEEP=1 を付けると、終わっても環境を残す
set -euo pipefail
cd "$(dirname "$0")/../.."

# 版ごとに subshell で走らせる。片付け（trap）が関数を抜けた後に動くので、変数は local にしない
run_one() { # 版 利用者画面のポート
  version=$1 data=e2e/upgrade/data/$1 out=e2e/test-results/upgrade-$1
  export UPGRADE_FROM=$version E2E_FRONTEND_PORT=$2 E2E_ADMIN_PORT=$(($2 + 1))
  files=(-f deploy/vision/compose.yml -f e2e/compose.e2e.yml)
  # その版の .env にあたる設定があれば、更新の後もそのまま渡す
  [ ! -f "e2e/upgrade/compose.$version.yml" ] || files+=(-f "e2e/upgrade/compose.$version.yml")
  # project の名前には「.」を使えない
  dc() { docker compose -p "idobata-upgrade-${version//./-}" "${files[@]}" "$@"; }
  finish() {
    status=$?
    mkdir -p "$out"
    dc logs --no-color --timestamps >"$out/compose.log" 2>&1 || true
    [ "$status" -eq 0 ] || dc logs --no-color --tail 40 || true
    [ "${KEEP:-}" = 1 ] || dc down --volumes >/dev/null 2>&1 || true
    exit "$status"
  }
  trap finish EXIT

  dc down --volumes >/dev/null 2>&1 || true
  dc build --quiet
  # 今の版を起動する前に、前の版が残したボリュームの中身を戻す
  dc up --detach --wait --quiet-pull mongo
  dc exec -T mongo mongorestore --quiet --archive --gzip <"$data/mongo.archive.gz"
  restore() { dc run --rm --no-deps -T --entrypoint tar "$1" -xzf - -C "$2"; }
  restore idea-backend /app/vision/idea-discussion/backend/uploads <"$data/uploads.tgz"
  [ ! -f "$data/chroma.tgz" ] || restore python-service /data/chroma <"$data/chroma.tgz"
  dc up --detach --wait --quiet-pull
  npx playwright test --config e2e/upgrade
}

docker volume create idobata-e2e-numba-cache >/dev/null
versions=("$@")
[ $# -gt 0 ] || versions=($(ls e2e/upgrade/data))
port=18590 pids=()
for version in "${versions[@]}"; do
  [ -d "e2e/upgrade/data/$version" ] || { echo "e2e/upgrade/data/$version がありません" >&2; exit 2; }
  (run_one "$version" "$port") > >(sed -u "s/^/[$version] /") 2>&1 &
  pids+=($!)
  port=$((port + 2))
done
failed=0
for i in "${!pids[@]}"; do
  wait "${pids[$i]}" || { echo "--- ${versions[$i]} からの更新テストが失敗しました"; failed=1; }
done
exit "$failed"
