#!/usr/bin/env bash
# 前の版を実際に動かして、更新テストのデータ（data/<版>/）を作る。
# usage: e2e/upgrade/make-data.sh v2.0.0
# 新しい版を出したら、その版のタグで 1 回走らせて、できたファイルを commit する。
# 一度出した版のデータは変わらないので、CI では作り直さない
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD version=$1
src=$(mktemp -d) data=$root/e2e/upgrade/data/$version
export E2E_FRONTEND_PORT=18570 E2E_ADMIN_PORT=18571
files=(-f deploy/vision/compose.yml -f e2e/compose.e2e.yml)
dc() { (cd "$src" && docker compose -p idobata-upgrade-make "${files[@]}" "$@"); }
finish() {
  status=$?
  [ "$status" -eq 0 ] || dc logs --no-color --tail 40 || true
  dc down --volumes >/dev/null 2>&1 || true
  git worktree remove --force "$src"
  exit "$status"
}

git worktree add --quiet --detach --force "$src" "$version"
trap finish EXIT
if [ ! -d "$src/e2e" ]; then
  # E2E が入る前の版（v2.0.0 まで）は、今の E2E を借りて動かす。プロンプトの形が違うので、答え方を足す
  cp -r e2e "$src/e2e"
  files+=(-f "$root/e2e/upgrade/compose.make.yml")
fi
[ ! -f "e2e/upgrade/compose.$version.yml" ] || files+=(-f "$root/e2e/upgrade/compose.$version.yml")

dc down --volumes >/dev/null 2>&1 || true
mkdir -p "$data"
docker volume create idobata-e2e-numba-cache >/dev/null
if [ "$version" = v1.0.1 ]; then
  dc up --build --detach --wait mongo idea-backend web fake-llm
  node e2e/upgrade/make-v1.0.1.mjs "http://localhost:$E2E_FRONTEND_PORT"
else
  dc up --build --detach --wait
  # 終了とログイン必須は、参加者の画面を開けなくするので外す
  ln -s "$root/node_modules" "$src/node_modules"
  npx playwright test --config "$src/e2e" --grep-invert "終了すると|ログイン必須"
  dc exec -T python-service tar -C /data/chroma -czf - . >"$data/chroma.tgz"
fi
dc exec -T idea-backend tar -C /app/vision/idea-discussion/backend/uploads -czf - . >"$data/uploads.tgz"
dc exec -T mongo mongodump --quiet --db idea_discussion_db --archive --gzip >"$data/mongo.archive.gz"
# 参加者は、ブラウザに残った ID で本人と見分けられる
dc exec -T mongo mongosh --quiet idea_discussion_db --eval '
  const userOf = (message) => db.chatthreads.findOne({ "messages.0.content": message }).userId;
  print(JSON.stringify({ hanako: userOf("朝のバスが混んで乗れない"), taro: userOf("停留所に屋根がない") }, null, 2));
' >"$data/people.json"
ls -l "$data"
