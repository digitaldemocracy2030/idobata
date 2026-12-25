# いどばたビジョンを本番環境で動かす

> **v1.0 への修正は終わりました。** 不具合や脆弱性が見つかっても、v1.0 は直しません。[v2.0](https://github.com/digitaldemocracy2030/idobata/releases/tag/v2.0.0) に移ってください。
>
> - いどばたビジョンをこれから使う: [v2.0 の本番の手順](https://github.com/digitaldemocracy2030/idobata/blob/v2.0/docs/production-setup.md)
> - v1.0 のいどばたビジョンを動かしている: [v1.0 から移すとき](https://github.com/digitaldemocracy2030/idobata/blob/v2.0/docs/production-setup.md#v10-から移すとき)。データは引き継げますが、`git pull` だけでは移れません
> - いどばた政策を使っている: v2.0 には入っていません。[idobata-policy](https://github.com/digitaldemocracy2030/idobata-policy) に分けました

## 重要なドキュメント

- [プロジェクト概要](../README.md)
- [プロジェクト状況](./project_status.md) (開発者向け)
- [開発環境構築ガイド](./development-setup.md) (開発者向け)
- [本番環境で動かす](./production-setup.md) (ホスティングする人向け、本ドキュメント)
- [コントリビューションガイド](./CONTRIBUTING.md) (開発者向け)

このドキュメントは、いどばたビジョン（`vision/`）を自分の組織でホスティングする人向けに、1 台のサーバーで docker compose を使って本番の形で動かす手順を説明します。いどばた政策（`policy/`）は対象外です。

[開発環境構築ガイド](./development-setup.md)の `docker-compose.yml` は開発用です。フロントと管理画面を vite の開発サーバーで動かし、ソースをマウントしてホットリロードします。そのまま本番に出すと、開発サーバーのプロセスが落ちることがあるので、本番では次の構成を使ってください。

## 構成

設定ファイルは [`deploy/vision/`](../deploy/vision/) にあります。

```
ブラウザ ── (HTTPS: 前段のロードバランサやリバースプロキシ) ──┐
                                                               ▼
  web（nginx）  :8080 利用者画面の静的ファイル ─┬─ /api, /uploads, /socket.io ─▶ idea-backend :3000 ─▶ mongo
                :8081 管理画面の静的ファイル   ─┘                                      │
                                                                                       └─▶ python-service :8000（任意）
```

| サービス | 中身 |
|---|---|
| `web` | `vision/frontend`（利用者画面）と `vision/admin`（管理画面）を静的ファイルにビルドし、nginx で配信します（[`web.Dockerfile`](../deploy/vision/web.Dockerfile)、[`nginx.conf`](../deploy/vision/nginx.conf)）。`/api`・`/uploads`・`/socket.io` は backend に渡すので、ブラウザから見ると API はページと同じオリジンにあります |
| `idea-backend` | `vision/idea-discussion/backend` の Dockerfile の `production` ステージ。外には公開しません |
| `mongo` | MongoDB 7。データはボリューム `mongo_data` に残ります |
| `python-service` | 管理画面の「埋め込み」「クラスタリング」を使うときだけ動かします（`embedding` プロファイル、`OPENAI_API_KEY` と `PYTHON_SERVICE_API_KEY` が要ります）。外には公開しません。idea-backend だけが呼びます |

利用者画面と管理画面は、別のポート（既定で 8080 と 8081）で配信します。前段で、それぞれに別のホスト名を割り当ててください（例: 利用者画面は `https://idobata.example.org`、管理画面は `https://admin.idobata.example.org`）。管理画面のホスト名には、組織の IP 制限やアクセス制御をかけておくと安全です。

HTTPS は、この構成の前段（クラウドのロードバランサ、Caddy、別の nginx など）で終端する想定です。WebSocket（`/socket.io`）を通せるように設定してください。

## 前提

- Docker と Docker Compose が入った Linux のサーバー
- LLM の API キー。既定は [OpenRouter](https://openrouter.ai/) です。OpenAI 互換の API（Azure OpenAI の v1 API、組織の LLM ゲートウェイ、LiteLLM など）にも替えられます（後の「外部への送り先」を参照）
- 「埋め込み」「クラスタリング」を使うなら、OpenAI の API キー

## 手順

### 1. ソースを取得し、`.env` を作る

```bash
git clone --branch v1.0 https://github.com/digitaldemocracy2030/idobata.git
cd idobata
cp .env.template .env
```

このブランチの最後の版は v1.0.1 で、この後の修正はありません。新しく始めるときは、v1.0 ではなく [v2.0 の手順](https://github.com/digitaldemocracy2030/idobata/blob/v2.0/docs/production-setup.md)を使ってください。

`.env` のうち、いどばたビジョンの本番で使うのは次の変数です。GitHub やいどばた政策の変数は、空のままで構いません。

| 変数 | 設定する値 |
|---|---|
| `OPENROUTER_API_KEY` | OpenRouter の API キー（`LLM_API_KEY` を使わないときは必須） |
| `LLM_BASE_URL`・`LLM_API_KEY` | LLM を OpenRouter 以外の OpenAI 互換の API に送るときだけ。送り先の URL とキー（後の「外部への送り先」を参照） |
| `LLM_MODEL`・`LLM_PRO_MODEL`・`LLM_VISUAL_MODEL` | 使う LLM のモデル ID（任意）。空なら既定の `google/gemini-3.8-flash` を使います。モデルは提供が終わることがあるので、そのときは [OpenRouter のモデル一覧](https://openrouter.ai/models)で今あるモデルを確かめて設定してください。`LLM_BASE_URL` で送り先を替えるときは、3 つとも設定してください。`LLM_API_KEY` も必ず設定してください（空だと、`OPENROUTER_API_KEY` の値がその送り先に送られます） |
| `JWT_SECRET` | 管理画面のログインのトークンに署名する鍵。`openssl rand -hex 32` などで作った長いランダムな文字列（必須） |
| `JWT_EXPIRES_IN` | 管理画面のログインの有効期間（例: `1d`）。空だとログインに失敗します（必須） |
| `ADMIN_BOOTSTRAP_TOKEN` | 最初の管理者を作るときだけ使うトークン。`openssl rand -hex 32` などで作った長いランダムな文字列。作り終えたら空に戻します（後の「3. 最初の管理者を作る」を参照） |
| `IDEA_CORS_ORIGIN` | 利用者画面と管理画面の公開 URL を、カンマ区切りで（例: `https://idobata.example.org,https://admin.idobata.example.org`） |
| `API_BASE_URL` | 利用者画面の公開 URL（例: `https://idobata.example.org`）。プロフィール画像の URL を作るのに使います。空だと `http://localhost:3000` になり、画像が表示されません |
| `OPENAI_API_KEY` | `python-service` を動かすときだけ |
| `OPENAI_BASE_URL`・`EMBEDDING_MODEL` | `python-service` の埋め込みを OpenAI 以外の OpenAI 互換の API に送るときだけ。送り先の URL と、その送り先でのモデル名（Azure OpenAI ならデプロイ名） |
| `RATE_LIMIT_CHAT_PER_USER_PER_MINUTE`・`RATE_LIMIT_CHAT_PER_IP_PER_MINUTE`・`RATE_LIMIT_CHAT_PER_IP_PER_DAY` | AI のチャットの回数制限（既定は 1 人 1 分 10 回、1 つの IP から 1 分 600 回、1 日の上限なし）。0 で外れます（任意。後の「研修や授業で使うとき」を参照） |
| `RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES` | 1 つの IP からの、管理者のログインの失敗の上限（既定は 15 分に 10 回）（任意） |
| `PYTHON_SERVICE_API_KEY` | `python-service` を動かすときだけ。idea-backend が python-service を呼ぶときの共有の鍵です。`openssl rand -hex 32` などで作った長いランダムな文字列にします。2 つのサービスは同じ `.env` を読むので、1 か所に書けば両方に届きます。空だと python-service は `/api/*` を `503` で断ります |

`NODE_ENV`・`MONGODB_URI`・`TRUST_PROXY` は [`compose.yml`](../deploy/vision/compose.yml) で上書きするので、`.env` の値は使われません。`TRUST_PROXY` は、回数制限で利用者の IP を取るために、前段の web（nginx）を 1 段だけ信じる設定（`1`）です。web の前にもう 1 段（クラウドのロードバランサーなど）を置くなら、`compose.yml` で `2` にしてください。

### 2. ビルドして起動する

リポジトリの root で実行します。

```bash
docker compose -f deploy/vision/compose.yml up -d --build
```

「埋め込み」「クラスタリング」も使うなら、`--profile embedding` を付けます。

```bash
docker compose -f deploy/vision/compose.yml --profile embedding up -d --build
```

公開するポートを変えるときは、`IDOBATA_FRONTEND_PORT`・`IDOBATA_ADMIN_PORT` を指定します（例: `IDOBATA_FRONTEND_PORT=80 docker compose -f deploy/vision/compose.yml up -d`）。

起動したことは、次で確かめられます。

```bash
docker compose -f deploy/vision/compose.yml ps
docker compose -f deploy/vision/compose.yml logs idea-backend   # "Backend server listening on port 3000" が出ていれば OK
curl http://localhost:8080/api/themes                           # [] が返れば、nginx から backend まで通っている
```

### 3. 最初の管理者を作る（公開する前に）

最初の管理者は、管理者が 1 人もいないときだけ API で作れます。作るには、`.env` の `ADMIN_BOOTSTRAP_TOKEN` を設定し、同じ値を `x-admin-bootstrap-token` ヘッダーで送ります。トークンを知らない人は作れませんが、念のため**サーバーを外に公開する前に**作ってください。

`.env` に `ADMIN_BOOTSTRAP_TOKEN` を書いていなかったときは、書いてから `docker compose -f deploy/vision/compose.yml up -d` でコンテナを作り直します。

```bash
curl -X POST http://localhost:8081/api/auth/initialize \
  -H "Content-Type: application/json" \
  -H "x-admin-bootstrap-token: .env の ADMIN_BOOTSTRAP_TOKEN の値" \
  -d '{"email":"admin@example.org","password":"十分に長いパスワード","name":"管理者"}'
```

`201` と「初期管理者ユーザーが正常に作成されました」が返れば成功です。`ADMIN_BOOTSTRAP_TOKEN` が空のときは `403`、ヘッダーの値が違うときは `401` が返ります。「管理者ユーザーは既に初期化されています」（`403`）が返ったときは、すでに誰かが作っています。心当たりがなければ、データを消して作り直してください。

作り終えたら、`.env` の `ADMIN_BOOTSTRAP_TOKEN` を空に戻し、`docker compose -f deploy/vision/compose.yml up -d` でコンテナを作り直してください。2 人目からの管理者を追加する画面は、今はありません。ログインした管理者のトークンを付けて、API（`POST /api/auth/users`）で作ります。

```bash
# 管理画面と同じ API で、1 人目の管理者としてログインしてトークンを得る
TOKEN=$(curl -s -X POST http://localhost:8081/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.org","password":"十分に長いパスワード"}' | sed -E 's/.*"token":"([^"]+)".*/\1/')

curl -X POST http://localhost:8081/api/auth/users \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"email":"editor@example.org","password":"別の長いパスワード","name":"2 人目","role":"admin"}'
```

### 4. 管理画面でテーマを作る

1. 管理画面（既定で `http://サーバー:8081`）に、3. で作ったアカウントでログインする
2. 「サイト設定」で、サイトの名前や説明を自分の組織のものにする
3. テーマを作り、アクティブにする
4. 利用者画面（既定で `http://サーバー:8080`）でテーマに意見を投稿する
5. 意見が集まったら、管理画面で「重要論点生成」を押す。利用者画面のトップに出るのは、テーマではなく重要論点です

## 外部への送り先

組織のセキュリティの手続き（情報資産の台帳への登録や、生成 AI の利用の審査など）のために、いどばたビジョンがどこへ何を送るかをまとめます。

| 送り元 | 送り先 | 送るもの | 替え方 |
|---|---|---|---|
| `idea-backend` | LLM の API（既定は OpenRouter、`https://openrouter.ai/api/v1`） | 参加者のチャットの発言と AI の応答、抽出した課題・解決策、テーマの説明。重要論点やレポートの生成では、テーマに集まった意見をまとめて送ります | `LLM_BASE_URL`・`LLM_API_KEY`・`LLM_MODEL`・`LLM_PRO_MODEL`・`LLM_VISUAL_MODEL` |
| `python-service`（動かすときだけ） | 埋め込みの API（既定は OpenAI） | 課題・解決策の文 | `OPENAI_BASE_URL`・`OPENAI_API_KEY`・`EMBEDDING_MODEL` |
| 参加者と管理者のブラウザ | Google Fonts（`fonts.googleapis.com`・`fonts.gstatic.com`） | フォントのファイルを読み込むだけで、意見の中身は送りません。利用者画面の `index.html` と、イラストまとめの HTML が読み込みます | 今は設定では替えられません |

LLM を OpenRouter 以外に向けるときは、OpenAI 互換の Chat Completions API（`response_format: { type: "json_object" }` を含む）に対応している必要があります。例として Azure OpenAI の v1 API なら、`LLM_BASE_URL` を `https://<リソース名>.openai.azure.com/openai/v1/` にし、`LLM_API_KEY` にはそのリソースのキー、`LLM_MODEL` などの 3 つにはデプロイ名を書きます。

backend は、LLM への入力と出力をそのまま標準出力にログとして出します（`docker compose -f deploy/vision/compose.yml logs idea-backend` で見られます）。参加者の発言が含まれるので、ログの保存先と保存期間、読める人を決めておいてください。

## 更新

```bash
git pull
docker compose -f deploy/vision/compose.yml up -d --build
```

利用者画面と管理画面はビルドの時にイメージに入るので、更新のたびに `--build` が要ります。

v1.0 のリリースより前に clone した環境は、`main` を追いかけたままです。次のように `v1.0` ブランチに切り替えてから、上の手順で更新してください（どのブランチかは `git branch --show-current` で分かります）。切り替えの前に、後の「バックアップ」の手順でデータを保存しておくと安全です。

```bash
git fetch origin
git switch v1.0
```

## バックアップ

残す必要があるのは、次の 2 つのボリュームです。

- `mongo_data`: テーマ・意見・論点・管理者など、すべてのデータ
- `uploads`: 利用者のプロフィール画像

MongoDB は、たとえば次のように書き出せます。

```bash
docker compose -f deploy/vision/compose.yml exec mongo mongodump --archive --gzip > idobata-$(date +%Y%m%d).archive.gz
```

## 研修や授業で使うとき

AI のチャットには回数制限があります。研修や授業では大勢が同じネットワーク（同じグローバル IP）から使うので、1 人ずつは細かく、IP ごとは大きく数えています。

- 1 人（IP と userId の組）は 1 分に 10 回まで。AI の返事を待ってから次を送る使い方なら、まず届きません
- 1 つの IP からは 1 分に 600 回まで。300 人が 1 分に 2 回ずつ送っても届かない値です。それより大きな会で使うなら、`RATE_LIMIT_CHAT_PER_IP_PER_MINUTE` を大きくするか `0` にしてください
- 1 つの IP からの 1 日の上限は、既定ではありません。公開して誰でも使える形で運用していて、LLM の費用を抑えたいときは `RATE_LIMIT_CHAT_PER_IP_PER_DAY` を設定します

上限に当たると、利用者の画面には「メッセージの送信が多すぎます。しばらく待ってから送ってください。」と出て、backend のログには `[RateLimit] RATE_LIMIT_CHAT_PER_IP_PER_MINUTE の上限（600）に達しました` のように、どの上限かが出ます。値を変えたら `docker compose -f deploy/vision/compose.yml up -d` でコンテナを作り直してください。

### 回数制限と、LLM の費用の上限

回数制限は、1 人がループで送り続けるような事故と、管理者のパスワードの総当たりを防ぐためのものです。**LLM の費用の上限にはなりません。**

- 参加者の 1 回の送信で、LLM は 1 回ではなく、何回も呼ばれます。チャットの返事に 1 回、意見の抽出に 1 回、さらに抽出した意見ごとに、すべての重要論点と 1 回ずつ結び付けを判定します。重要論点が 6 つ、抽出が 2 件なら、1 回の送信で約 14 回です
- IP ごとの上限は研修を止めないために緩くしてあり、IP を変えれば逃れることもできます
- `compose.yml` を使わず、前段に別のプロキシ（自前の nginx、クラウドのロードバランサーなど）を置くときは、`.env` の `TRUST_PROXY` にその段数を設定してください。設定しないと全員が同じ IP に見え、IP ごとの上限がサイト全体の上限になります

費用の上限は、OpenRouter の API キーに付けてください。OpenRouter はキーごとに使える額の上限（Credit limit）と、日・週・月ごとのリセットを設定できます（[OpenRouter の API キーの説明](https://openrouter.ai/docs/guides/overview/auth/api-keys)）。上限に達すると、そのキーのリクエストは断られ、その間は全員の AI のチャットが止まります。研修の日に当たらない額にしておき、利用量は OpenRouter の画面で見てください。埋め込み（`python-service`）を使うなら、OpenAI のキーにも予算の上限を付けます。 `LLM_BASE_URL` で OpenRouter 以外に送っているときは、その送り先の予算や使用量の上限の仕組み（クラウドの予算のアラート、LLM ゲートウェイの上限など）で付けてください。

## うまく動かないとき

- **AI チャットで「エラーが発生しました」になる**: `docker compose -f deploy/vision/compose.yml logs idea-backend` を見てください。OpenRouter の `404` なら、`LLM_MODEL` などのモデルが提供終了しています。`401` なら `OPENROUTER_API_KEY` が違います。`.env` を直したら `docker compose -f deploy/vision/compose.yml up -d` でコンテナを作り直します
- **管理画面にログインできない**: `JWT_SECRET` と `JWT_EXPIRES_IN` が設定されているかを確かめてください
- **チャットの応答が画面に出ない**: 前段のプロキシが WebSocket（`/socket.io`）を通しているかを確かめてください
- **プロフィール画像が表示されない**: `API_BASE_URL` が利用者画面の公開 URL になっているかを確かめてください
- **「埋め込み」「クラスタリング」が失敗する**: `docker compose -f deploy/vision/compose.yml --profile embedding logs python-service` を見てください。`PYTHON_SERVICE_API_KEY is not set` なら、`.env` に `PYTHON_SERVICE_API_KEY` を設定していません。`401` なら、idea-backend と python-service で値が違います（`.env` を直した後に、コンテナを作り直していないときも起きます）
