# AGENTS.md

AI のコーディングエージェント（Claude Code、Codex、Cline など）向けの、このリポジトリで作業するときの約束と注意点です。Claude Code は `CLAUDE.md`（`@AGENTS.md` の 1 行）を経由してこのファイルを読みます。人間向けの説明は [README](./README.md) と [docs/](./docs/) にあります。

## リポジトリの構成

いどばたビジョン（`vision/`）の monorepo です。npm workspaces で、root の `package.json` に 3 つの workspace が並んでいます。いどばた政策（`policy/`）は、2026-12-23 に [idobata-policy](https://github.com/digitaldemocracy2030/idobata-policy) へ分けました。`v1.0` ブランチには残っています。

| ディレクトリ | 中身 |
|---|---|
| `vision/frontend` | ビジョンの利用者画面（React + TypeScript、Vite） |
| `vision/admin` | ビジョンの管理画面（React + TypeScript、Vite） |
| `vision/idea-discussion/backend` | ビジョンのバックエンド（Node.js、Express、MongoDB／mongoose） |
| `vision/python-service` | 埋め込みを作る Python のサービス（workspace ではない） |
| `e2e/` | 本番用の構成を画面から通すテスト（Playwright） |
| `docs/` | 開発者向けの文書（[開発環境の構築](./docs/development-setup.md)、[コントリビューションガイド](./docs/CONTRIBUTING.md)） |

Issue には、どちらの話かを示すラベル `vision`・`policy-editor`（政策）・`repo-wide`（repo 全体）が付いています。政策の Issue も、扱いが決まるまでこの repo に残しています。

## よく使うコマンド

root で実行します。

```bash
npm ci              # 依存を入れる（CI と同じ）
npm run check       # lint（Biome）+ 型検査 + テスト
npm run e2e         # 本番用の compose を起動し、いつもの手順を画面で通す（Docker が要る。CI でも走る）
npm run e2e:upgrade # 前の版で作ったデータを今の版で開き、使い続けられることを確かめる（Docker が要る。CI でも走る）
npm run format      # Biome で整形
npm run knip        # 使われていないファイル・依存・export の検出
```

アプリを動かすのは docker compose です。

```bash
cp .env.template .env   # JWT_SECRET と SYSTEM_CONFIG_ENCRYPTION_KEY を設定（LLM のキーは起動後に管理画面で登録）
docker compose up --build -d frontend idea-backend mongo admin
```

詳しい手順と、管理者ユーザーの作り方は [docs/development-setup.md](./docs/development-setup.md) にあります。

## 作業の約束

- 文書・コメント・コミットメッセージ・PR は日本語で書いてください
- 変更を出す前に `npm run check` を通してください。CI は、これと `npm run e2e`・`npm run e2e:upgrade`、python-service の `pytest` を走らせます
- PR は [PR テンプレート](./.github/PULL_REQUEST_TEMPLATE.md) に沿って書いてください。テンプレートの CLA（[CLA.md](./CLA.md)）への同意のチェックは、コントリビュータ本人が読んで付けるものです。エージェントが代わりに付けないでください
- 画面の部品は [shadcn/ui](https://ui.shadcn.com/) の形でそろえています（`vision/frontend/src/components/ui`・`vision/admin/src/components/ui`）。新しく作る前に、使えるものがないかを見てください。アイコンは `lucide-react` を使います
- 新機能や大きな設計の変更は、実装の前に Issue で方針を相談する決まりです（[コントリビューションガイド](./docs/CONTRIBUTING.md)）
- `.env` や鍵のファイルをコミットしないでください。脆弱性を見つけたら、公開の Issue ではなく、GitHub の非公開の脆弱性報告（リポジトリの Security タブの「Report a vulnerability」）で知らせてください

## つまずきやすい点

- **2026-06-30 より前のパスは今と違う。** [PR 501](https://github.com/digitaldemocracy2030/idobata/pull/501) で `frontend/`・`idea-discussion/`・`policy-edit/` などを `vision/` と `policy/` の下に移し、[PR 502](https://github.com/digitaldemocracy2030/idobata/pull/502) で政策の MCP サーバーを無くしました。その `policy/` も、別の repo に移っています。古い Issue・PR・fork の差分は古いパスのまま書かれています
- **DB に触れるテストは `vision/idea-discussion/backend/tests/integration/` にある。** 本物の Express（`app.ts`）と MongoDB（mongodb-memory-server-core が起動する mongod 7.0。テストの実行全体で 1 つだけ起動し、ファイルごとに別のデータベースを使う。`tests/db/globalSetup.ts`・`tests/db/realMongo.ts`）を通し、LLM と Socket.IO（とチャットの後の抽出）だけを差し替えて API を外から叩きます。モデルの保存時のフックを本物の DB で確かめるテストは `tests/db/` にあります。`npm run check` で一緒に走ります。初回は mongod（約 80MB）をダウンロードするので時間がかかります。テストは supertest を直接 import せず、`tests/helpers/loopbackServer.ts` の `request` を使います（Biome で強制しています）。他のテストはモデルを mock にした単体テストで、DB の破壊的変更は捕まえません。モデルや DB まわり、認可を変えたら、ここにテストを足してください。拒否されるべき操作が拒否されること（他の参加者のスレッド、管理者でない人）も書きます。テストが本当に守っているかは、わざとコードを壊して確かめられます（mutation testing。`vision/idea-discussion/backend` で `npm run test:mutation`、約 20 分。対象のファイルは `stryker.config.json` の `mutate`。結果は `reports/mutation/mutation.html`）
- **つなぎ目は E2E でしか捕まらない。** nginx の設定、Docker のイメージ、画面と API、backend と python-service の間の食い違いは、`npm run check` では見つかりません。`npm run e2e` が、LLM だけを偽物に替えた本番用の構成で、会を開く人と参加者のいつもの手順を通します。いつもの手順を変えたら `e2e/tests/session.spec.ts` を、LLM を呼ぶ処理を足したら `e2e/fake-llm.mjs` を、一緒に直してください（[e2e/README.md](./e2e/README.md)）
- **DB の形を変えたら、前の版のデータでも動くかを見る。** 必須の項目を足す、項目の型や名前を変える、といった変更は、新しく作ったデータのテストでは壊れたことが分かりません。`npm run e2e:upgrade` が、v1.0.1 と v2.0.0 を実際に動かして作ったデータを今の版で開きます。新しい版を出したら、その版のデータを足してください（[e2e/README.md](./e2e/README.md) の「更新テスト」）
- **`server.ts` は読み込むだけで MongoDB につなぎ、ポートを開く。** Express の組み立ては `app.ts` にあり、テストは `app.ts` だけを読み込みます。ルートやミドルウェアは `app.ts` に足してください。新しいルートを足したら、`tests/routeAuth.test.ts` の mount の一覧にも足します（管理用の書き込みに認証が付いているかを、すべてのルートで確かめるテストです）
- **mongoose 9 の `pre` フックは `next` を受け取らない。** async 関数にして、エラーは throw します
- **lockfile が 2 つある。** `vision/frontend` は workspace ですが、docker compose がこのディレクトリだけをマウントして `npm install` するので、自前の `package-lock.json` を持っています。依存を変えるときは root と `vision/frontend` の両方を更新してください
- **lockfile は node 24（npm 11）で書く。** CI と Docker は node 24 です（node 20 は 2026-04-30 に EOL）。古い npm で書いた lockfile は形式が変わるので、最後に node 24 の環境で `npm install` し直し、もう一度 install しても差分が出ないことを確かめてください
- **Dockerfile は依存の置き場所を前提にしている。** `vision/idea-discussion/backend` の Dockerfile は root の `node_modules` だけをコピーします。依存の入れ直しで workspace の下の `node_modules` に置かれたパッケージは、コンテナから見えなくなります。依存を変えたら、イメージを実際に起動して確かめてください
- **既定の LLM モデルは提供終了することがある。** モデルが OpenRouter から消えると、AI チャットは 500 になり、画面には一般的なエラーしか出ません。管理画面のシステム設定の「用途ごとのモデル」で差し替えられます。`.env` の `LLM_MODEL` などは、v1.0 から移すときに起動時に 1 回だけ取り込むためのもので、その後は読みません（[Issue 517](https://github.com/digitaldemocracy2030/idobata/issues/517)）
- **チャットのメッセージの種類を `instanceof` で見分けている箇所がある。** API から取った値をキャストしただけではクラスのインスタンスにならず、表示が崩れます。新しく書くなら role の値で分けてください
- **プロンプトの文言を一括置換しない。** 用語を変えたとき、プロンプトの別の語まで置き換わったことがあります（[PR 428](https://github.com/digitaldemocracy2030/idobata/pull/428)）。プロンプトの変更は差分を読んで確かめてください

開発で踏んだ落とし穴は、[いどばた開発者Wiki の「つまずきやすい点」](https://nishio.github.io/idobata-developer-wiki/analyses/gotchas)にもまとめています。
