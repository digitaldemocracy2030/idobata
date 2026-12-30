# いどばたビジョンを本番環境で動かす

## 重要なドキュメント

- [プロジェクト概要](../README.md)
- [開発環境構築ガイド](./development-setup.md) (開発者向け)
- [本番環境で動かす](./production-setup.md) (ホスティングする人向け、本ドキュメント)
- [コントリビューションガイド](./CONTRIBUTING.md) (開発者向け)

このドキュメントは、いどばたビジョン（`vision/`）を自分の組織でホスティングする人向けに、1 台のサーバーで docker compose を使って本番の形で動かす手順を説明します。[いどばた政策](https://github.com/digitaldemocracy2030/idobata-policy)は対象外です。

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
| `python-service` | 管理画面の「埋め込み」「クラスタリング」を使うときだけ動かします（`embedding` プロファイル、`PYTHON_SERVICE_API_KEY` が要ります）。埋め込みの接続先とキーは、管理画面のシステム設定で登録したものを idea-backend が呼ぶたびに渡します。外には公開しません。idea-backend だけが呼びます |

利用者画面と管理画面は、別のポート（既定で 8080 と 8081）で配信します。前段で、それぞれに別のホスト名を割り当ててください（例: 利用者画面は `https://idobata.example.org`、管理画面は `https://admin.idobata.example.org`）。管理画面のホスト名には、組織の IP 制限やアクセス制御をかけておくと安全です。

HTTPS は、この構成の前段（クラウドのロードバランサ、Caddy、別の nginx など）で終端する想定です。WebSocket（`/socket.io`）を通せるように設定してください。

## 前提

- Docker と Docker Compose が入った Linux のサーバー
- LLM の API キー。既定は [OpenRouter](https://openrouter.ai/) です。OpenAI 互換の API（OpenAI・LiteLLM・Ollama など）や Azure OpenAI にも替えられます。キーは `.env` ではなく、起動した後に管理画面のシステム設定で登録します（後の「4. 管理画面で LLM の接続先を登録する」を参照）
- 「埋め込み」「クラスタリング」を使うなら、埋め込みの API のキー（LLM と同じ接続先を使うこともできます）

## 手順

### 1. ソースを取得し、`.env` を作る

```bash
git clone --branch v2.0 https://github.com/digitaldemocracy2030/idobata.git
cd idobata
cp .env.template .env
```

本番では、安定版の `v2.0` ブランチを使ってください。`main` は次の版を開発しているブランチで、互換性を壊す変更が入ることがあります。`v2.0` には、重大な不具合と脆弱性の修正だけが入ります。修正版（v2.0.1 など）は[リリースの一覧](https://github.com/digitaldemocracy2030/idobata/releases)で知らせ、後の「更新」の手順で取り込めます。

`v1.0` への修正は、v2.0 で終わりました。`v1.0` を動かしている場合は、後の「v1.0 から移すとき」の手順で移してください。

`.env` のうち、いどばたビジョンの本番で使うのは次の変数です。GitHub やいどばた政策の変数は、空のままで構いません。

| 変数 | 設定する値 |
|---|---|
| `SYSTEM_CONFIG_ENCRYPTION_KEY` | 管理画面で登録した API キーを、暗号化してデータベースに保存するための鍵（必須）。32 バイトの Base64 の文字列で、`openssl rand -base64 32` で作れます。後から変えると、保存済みの API キーを読めなくなります（管理画面で入れ直すことになります）。データベースのバックアップとは別の場所に控えておいてください |
| `JWT_SECRET` | 管理画面のログインのトークンに署名する鍵。`openssl rand -hex 32` などで作った長いランダムな文字列（必須）。空・以前の `.env.template` の例の値・1Password の参照（`op://…`）のままでは、backend は起動しません。短い値や推測できる値は、起動は止まりませんが、鍵を当てられるおそれがあるので使わないでください。この鍵を知っている人は管理者のトークンを作れるので、漏れたときは値を変えてください（全員がログインし直しになります） |
| `JWT_EXPIRES_IN` | 管理画面と、ログイン必須にした利用者画面のログインの有効期間（例: `1d`）。空だとログインに失敗します（必須） |
| `ADMIN_BOOTSTRAP_TOKEN` | 最初の管理者を作るときだけ使うトークン。`openssl rand -hex 32` などで作った長いランダムな文字列。作り終えたら空に戻します（後の「3. 最初の管理者を作る」を参照） |
| `IDEA_CORS_ORIGIN` | 利用者画面と管理画面の公開 URL を、カンマ区切りで（例: `https://idobata.example.org,https://admin.idobata.example.org`） |
| `API_BASE_URL` | 利用者画面の公開 URL（例: `https://idobata.example.org`）。プロフィール画像の URL を作るのに使います。空だと `http://localhost:3000` になり、画像が表示されません |
| `RATE_LIMIT_CHAT_PER_USER_PER_MINUTE`・`RATE_LIMIT_CHAT_PER_USER_PER_DAY`・`RATE_LIMIT_CHAT_PER_IP_PER_MINUTE`・`RATE_LIMIT_CHAT_PER_IP_PER_DAY` | AI のチャットの回数制限（既定は 1 人 1 分 10 回、1 つの IP から 1 分 600 回、1 日の上限はどちらもなし）。0 で外れます（任意。後の「研修や授業で使うとき」を参照） |
| `RATE_LIMIT_PROFILE_IMAGE_PER_IP_PER_HOUR` | 1 つの IP から 1 時間に送れるプロフィール画像の数（既定は 600）。サーバーのディスクを埋められないための上限です。0 で外れます（任意） |
| `RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES` | 1 つの IP からの、ログインの失敗の上限（既定は 15 分に 10 回）。管理画面と、ログイン必須にした利用者画面の合計で数えます（任意） |
| `PYTHON_SERVICE_API_KEY` | `python-service` を動かすときだけ。idea-backend が python-service を呼ぶときの共有の鍵です。`openssl rand -hex 32` などで作った長いランダムな文字列にします。2 つのサービスは同じ `.env` を読むので、1 か所に書けば両方に届きます。空だと python-service は `/api/*` を `503` で断ります |

1Password を使っている人は、`JWT_SECRET` と `SYSTEM_CONFIG_ENCRYPTION_KEY` を `.env` に書かずに渡すこともできます（任意。[秘密の値を 1Password から渡す](./secrets-1password.md)）。その場合は、この文書の `docker compose … up` のすべてに、`op run --env-file=op.env --` を前に付けて実行してください。

LLM と埋め込みの接続先・キー・モデル（`OPENROUTER_API_KEY`・`LLM_BASE_URL`・`LLM_API_KEY`・`LLM_MODEL`・`LLM_PRO_MODEL`・`LLM_VISUAL_MODEL`・`OPENAI_API_KEY`・`OPENAI_BASE_URL`・`EMBEDDING_MODEL`）は、`.env` には書かず、空のままにしてください。これらは v1.0 から移すときに、起動時に 1 回だけ取り込むためのものです（後の「v1.0 から移すとき」を参照）。`.env.template` をコピーしたときに見本の値が入っていたら、消してください。見本の値が本物のキーとして取り込まれます。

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

### 4. 管理画面で LLM の接続先を登録する

LLM と埋め込みの接続先・API キー・モデルは、管理画面の「システム設定」で登録します。登録するまで、AI のチャットや重要論点の生成は動きません（ダッシュボードに「LLM の API キーが設定されていません。」と出ます）。

1. 管理画面（既定で `http://サーバー:8081`）に、3. で作ったアカウントでログインし、「システム設定」を開く
2. 「LLM プロバイダー」で OpenRouter・OpenAI 互換・Azure OpenAI のどれかを選び、API キーを入れて、横の「保存」を押す。OpenRouter 以外では、接続先の URL も入れる
3. モデルの一覧が自動で取れ、「接続できました。」と出ることを確かめる。取れなければ、URL とキーを見直す
4. 「用途ごとのモデル」で、標準・上位・図表のモデルを選ぶ
   - 標準: チャット・重要論点の生成・レポートなど。上位: 意見の抽出と、意見と重要論点の結び付け。図表: ビジュアルレポート
   - OpenRouter では、空欄の用途は処理ごとの既定のモデルを使います
   - OpenRouter 以外では、3 つとも登録してください。登録していない用途の処理は、エラーで止まります
5. 「埋め込み」を使うなら、「埋め込みも LLM と同じプロバイダーを使う」を選ぶか、別の接続先・キーを入れ、「埋め込みのモデル」を決める
   - OpenRouter では、テーマの「埋め込み生成」の画面で選んだモデル、この欄のモデル、既定のモデルの順に使います
   - OpenRouter 以外では、この欄のモデルをすべてのテーマで使います。空欄だと、埋め込みはエラーで止まります
6. 「設定を保存」を押す

API キーは、`.env` の `SYSTEM_CONFIG_ENCRYPTION_KEY` で暗号化して保存します。保存に失敗するときは、この値が設定されているか（32 バイトの Base64 の文字列か）を確かめてください。

接続先の種類を切り替えると、用途ごとのモデルと埋め込みのモデルの欄は空になります（前の接続先のモデル名を、新しい接続先に送らないため）。新しい接続先で使うモデルを選んでから保存してください。種類を変えずに URL だけを変えたときは、欄はそのまま残るので、新しい接続先で使えるモデルか見直してください。

テーマの「AIパイプライン」でモデルを選んでいる処理は、接続先に関わらずそのモデルの名前を送ります。システム設定の「個別にモデルを選んでいるテーマ」に出るので、切り替えたら見直してください。

モデルを選んでいない処理は、システム設定のモデルに従います。システム設定を変えて、下書き以外のテーマで使うモデルが変わると、参加者の画面の「プロンプトとモデルの変更履歴」に、日時と変更の前後のモデルが残ります（サイト設定の「AI のプロンプトとモデルを参加者に見せる」が ON のとき）。

埋め込みのモデルか接続先を変えると、ベクトル検索・クラスタリングに使う埋め込みの作り直しが必要になります。システム設定の「埋め込みの作り直しが必要なテーマ」に出たテーマは、テーマの「埋め込み生成」の画面で作り直してください。費用がかかり、テーマの意見を接続先へ送り直すので、自動では作り直しません。重要論点の生成（クラスタリング方式）は、生成するたびに埋め込みを作るので、作り直しは要りません。

### 5. 管理画面でテーマを作る

1. 管理画面に、3. で作ったアカウントでログインする
2. 「サイト設定」で、サイトの名前や説明を自分の組織のものにする
3. テーマを作り、ステータスを「公開中」にする。利用者画面のトップの「意見募集中のテーマ」に出ます
4. 利用者画面（既定で `http://サーバー:8080`）でテーマに意見を投稿する
5. 意見が集まったら、管理画面で「重要論点生成」を押す。作った論点は下書きです。内容を確かめて公開すると、利用者画面のトップにも出ます

## SNS で共有したときの表示（OGP）

利用者画面の URL を SNS やチャットに貼ると、「いどばたビジョン」という題名、短い説明、共通の画像が出ます。どのページの URL でも同じで、テーマごとには変わりません。管理画面の「サイト設定」の名前や説明も、ここには使われません。

- **画像を替える**: `vision/frontend/public/images/ogp.png` を、同じ名前の 1200x630 の PNG で置き換えます
- **文言を替える**: `vision/frontend/index.html` の `og:site_name`・`og:title`・`og:description`・`description` を書き換えます。画像に合わせて `og:image:alt` も直してください

どちらも、`web` をビルドし直すと反映されます。SNS の側に前の表示がしばらく残ることがあります。git で管理しているファイルなので、書き換えた内容は控えておいてください。後の「更新」の `git pull` が、書き換えたファイルのために止まることがあります。

画像の URL は、`web` の nginx が、リクエストの `Host` と `X-Forwarded-Proto` から組み立てます。前段では、利用者が開いたホスト名を `Host` に、`https` を `X-Forwarded-Proto` に入れて渡してください（前段の nginx で HTTPS を終端しているなら `proxy_set_header Host $http_host;` と `proxy_set_header X-Forwarded-Proto $scheme;`）。次のコマンドで、`https://` で始まる自分のサイトの URL が出れば正しく渡っています。

```bash
curl -s https://idobata.example.org/ | grep 'property="og:image"'
```

## 外部への送り先

組織のセキュリティの手続き（情報資産の台帳への登録や、生成 AI の利用の審査など）のために、いどばたビジョンがどこへ何を送るかをまとめます。

| 送り元 | 送り先 | 送るもの | 替え方 |
|---|---|---|---|
| `idea-backend` | LLM の API（既定は OpenRouter、`https://openrouter.ai/api/v1`） | 参加者のチャットの発言と AI の応答、抽出した課題・解決策、テーマの説明。重要論点やレポートの生成では、テーマに集まった意見をまとめて送ります | 管理画面のシステム設定の「LLM プロバイダー」と「用途ごとのモデル」 |
| `python-service`（動かすときだけ） | 埋め込みの API（システム設定で登録した接続先） | 課題・解決策の文 | 管理画面のシステム設定の「埋め込み」 |
| 参加者と管理者のブラウザ | Google Fonts（`fonts.googleapis.com`・`fonts.gstatic.com`） | フォントのファイルを読み込むだけで、意見の中身は送りません。利用者画面の `index.html` と、イラストまとめの HTML が読み込みます | 今は設定では替えられません |

LLM を OpenRouter 以外に向けるときは、OpenAI 互換の Chat Completions API（`response_format: { type: "json_object" }` を含む）に対応している必要があります。例として Azure OpenAI なら、システム設定の「LLM プロバイダー」で「Azure OpenAI」を選び、URL を `https://<リソース名>.openai.azure.com` にし、API キーにはそのリソースのキー、用途ごとのモデルの 3 つにはデプロイ名を入れます。

backend は、LLM に送った内容と応答の本文を、既定ではログに出しません（v2.0.0 までは、すべて出していました。それまでのログには参加者の発言が残っています）。プロンプトの不具合などを調べるときだけ、`.env` に `LLM_LOG_CONTENT=true` と書いてコンテナを作り直すと、標準出力に出ます（`docker compose -f deploy/vision/compose.yml logs idea-backend` で見られます）。参加者の発言が含まれるので、ログの保存先と保存期間、読める人を決めてから使い、調べ終わったら外してください。

LLM を呼ぶたびに、使ったトークン数も `[LLM usage]` で始まる 1 行で出します（処理、モデル、入力・入力のうちキャッシュが効いた分・出力のトークン数、応答の終わり方 `finishReason`、かかった時間 `durationMs`。発言の本文は含みません）。応答が途中で切れたときは、`finishReason` が `length` になります。どの処理が多く使っているかは、次のように集計できます（`jq` が要ります）。

```bash
docker compose -f deploy/vision/compose.yml logs --no-log-prefix idea-backend \
  | sed -n 's/^\[LLM usage\] //p' \
  | jq -s 'group_by(.purpose) | map({purpose: .[0].purpose, calls: length, prompt: (map(.promptTokens) | add), cached: (map(.cachedTokens) | add), completion: (map(.completionTokens) | add)}) | sort_by(-.prompt)'
```

`purpose` は、管理画面の「AIパイプライン」の処理の ID です。このほかに、`other_opinions`（そのほかの意見のまとめ）と `theme_draft`（テーマの下書き）があります。

## 更新

```bash
git pull
docker compose -f deploy/vision/compose.yml up -d --build
```

利用者画面と管理画面はビルドの時にイメージに入るので、更新のたびに `--build` が要ります。「埋め込み」「クラスタリング」を使っているなら、`--profile embedding` も付けてください（付けないと `python-service` が古い版のまま残ります）。

`v1.0` ブランチを使っている環境は、この手順では v2.0 になりません。後の「v1.0 から移すとき」を見てください。

`main` を動かしている環境（どのブランチかは `git branch --show-current` で分かります）は、`v2.0` ブランチに切り替えてください。先に、後の「バックアップ」の手順でデータを保存しておきます。

- いどばたビジョンが TypeScript 版に置き換わった 2026-12-23 より前の `main` を動かしているなら、後の「v1.0 から移すとき」の手順で移します（最後に更新した時期は `git log -1 --format=%cd` で分かります）
- それより後の `main` なら、次のように切り替えてから、上の手順で更新します

```bash
git fetch origin
git switch v2.0
```

## v1.0 から移すとき

v2.0 では、LLM と埋め込みの接続先・API キー・モデルを、`.env` ではなく管理画面のシステム設定（データベース）で決めます。v1.0 の `.env` に書いていた設定は、v2.0 の idea-backend が起動したときに 1 回だけ、システム設定に取り込みます。

### 手順

1. 後の「バックアップ」の手順で、データを保存しておく
2. `.env` に `SYSTEM_CONFIG_ENCRYPTION_KEY` を足す（`openssl rand -base64 32` で作った値）。この値が無いと、取り込みは失敗します（ログに「`[Migration] .env の LLM・埋め込みの設定を取り込めませんでした（SYSTEM_CONFIG_ENCRYPTION_KEY が設定されていません）`」と出ます）。足してコンテナを作り直せば、次の起動で取り込みます
3. `.env` に、`.env.template` の見本の値のまま残っている LLM・埋め込みの変数があれば、消す（見本の値も、本物のキーとして取り込まれるため）
4. `TRUST_PROXY` を `true` にしていたら、前段のプロキシの段数（例: `1`）に変える。v1.0 は `true` を受け付けましたが、v2.0 の idea-backend は「`TRUST_PROXY=true は IP を詐称できるため使えません。`」というエラーを出して起動しません。`compose.yml` をそのまま使っているなら、`.env` の値は使われないので、変えなくてかまいません
5. `v2.0` ブランチに切り替えて、ビルドし直す
   ```bash
   git fetch origin
   git switch v2.0
   git pull
   docker compose -f deploy/vision/compose.yml up -d --build
   ```
   「埋め込み」「クラスタリング」を使っているなら、`python-service` もビルドし直すよう `--profile embedding` を付けます（`docker compose -f deploy/vision/compose.yml --profile embedding up -d --build`）
6. 取り込めたかを、idea-backend のログで確かめる
   ```bash
   docker compose -f deploy/vision/compose.yml logs idea-backend | grep Migration
   ```
   「`[Migration] .env の LLM・埋め込みの設定（…）を、システム設定に取り込みました。`」と出ていれば、括弧の中の変数を取り込んでいます。警告が出ていたら、その内容に沿って管理画面で直してください
7. 管理画面のシステム設定で、取り込んだ接続先とモデルを確かめる。画面の下に「この設定は、… に .env から取り込みました。」と出ます。「モデルの一覧を取得」で、接続できることも確かめてください
8. 管理画面のテーマの一覧で、状態を確かめる。v2.0 のテーマには状態があり、v1.0 の設定から次のように決まります。下書きのテーマは参加者に見えません。参加者に見せるものは「公開中」に変えてください
   | v1.0 の設定 | v2.0 の状態 |
   |---|---|
   | 有効 | 公開中 |
   | 有効で、「新規コメントを無効化」にチェック | 終了（読めるが、書き込めない） |
   | 無効 | 下書き |
9. 「埋め込み」「クラスタリング」を使っていたテーマは、テーマごとの「埋め込み」で作り直す。v2.0 は、埋め込みをテーマと埋め込みのモデルごとに分けて保存するので、v1.0 で作った埋め込みは使われません
10. `.env` から、取り込んだ LLM・埋め込みの変数を消し、`docker compose -f deploy/vision/compose.yml up -d` でコンテナを作り直す。取り込んだ後の v2.0 は、これらの変数を読みません。残しておくと、API キーが `.env` に平文のまま残ります

### 取り込みの決まり

`.env` の変数は、次のようにシステム設定に入ります。

| `.env` の変数 | システム設定 |
|---|---|
| `LLM_API_KEY`（無ければ `OPENROUTER_API_KEY`） | 「LLM」の API キー |
| `LLM_BASE_URL` | 「LLM プロバイダー」と、接続先の URL。`openrouter.ai` なら OpenRouter、`*.openai.azure.com` なら Azure OpenAI、それ以外は OpenAI 互換になります。無ければ OpenRouter です |
| `LLM_MODEL`・`LLM_PRO_MODEL`・`LLM_VISUAL_MODEL` | 「用途ごとのモデル」の標準・上位・図表。OpenRouter 以外の接続先で無い変数は、v1.0 が送っていた `google/gemini-3.8-flash` を登録し、ログに警告を出します |
| `OPENAI_API_KEY` | 「埋め込み」の API キー。LLM とは別の接続先として登録します |
| `OPENAI_BASE_URL` | 「埋め込み」の URL と種類（決め方は `LLM_BASE_URL` と同じ）。無ければ `https://api.openai.com/v1` です |
| `EMBEDDING_MODEL` | 「埋め込み」のモデル。無ければ `text-embedding-3-small` です |

- 取り込むのは、システム設定に LLM の設定が無く、まだ一度も取り込んでいないときだけです。一度取り込んだ後は、`.env` を書き換えても使われません。管理画面で API キーを消しても、`.env` から戻しません。設定を変えるときは、管理画面で直してください
- `.env` の URL が正しくないときは、何も保存しません。何も取り込めなかったときは、取り込んだ印も付けないので、`.env` を直してコンテナを作り直せば、次の起動で取り込みます
- `LLM_BASE_URL` だけがあり、`LLM_API_KEY` も `OPENROUTER_API_KEY` も無いときは、LLM の接続先は取り込みません（ログに警告が出ます）
- 取り込んだ後も `.env` に LLM・埋め込みの変数が残っていると、起動のたびにログに「`[Migration] .env の … は使われていません。`」と出て、システム設定の画面にも同じ案内が出ます。消してかまいません

### テーマの AI プロンプト

v1.0 のテーマの「AI プロンプト」は、idea-backend が起動したときに、テーマの編集画面の「AIパイプライン」タブにある、「チャット対話」のプロンプトに移します。AI との対話で使われるプロンプトは変わりません。

すでに v2.0（または開発中の `main`）で「チャット対話」のプロンプトを保存したテーマは、そのプロンプトを残し、使われていない v1.0 の「AI プロンプト」は消します。

v1.0 の画面には出なかったプロンプトが、v2.0 では既定で、テーマのページの「付録」に、使っているモデルと一緒に表示されます。参加者に見せたくないときは、管理画面のサイト設定で「AI のプロンプトとモデルを参加者に見せる」のチェックを外してください。更新した直後から表示されるので、見せたくないことが書かれているテーマは、移す前に v1.0 の管理画面で書き直しておくと確実です。

## バックアップ

残す必要があるのは、次の 2 つのボリュームです。

- `mongo_data`: テーマ・意見・論点・管理者など、すべてのデータ
- `uploads`: 利用者のプロフィール画像

次のように書き出せます。

```bash
docker compose -f deploy/vision/compose.yml exec -T mongo mongodump --archive --gzip > idobata-$(date +%Y%m%d).archive.gz
docker compose -f deploy/vision/compose.yml cp idea-backend:/app/vision/idea-discussion/backend/uploads ./idobata-uploads-$(date +%Y%m%d)
```

書き出したファイルには、参加者の発言が入っています。置き場所と、読める人を決めておいてください。

`.env` の `SYSTEM_CONFIG_ENCRYPTION_KEY` も、別の場所に控えておきます。この値が無いと、戻した後に、管理画面で登録した API キーを読めません（管理画面で登録し直すことになります）。

### 戻せるかを確かめる

壊れたファイルを取り続けていても、戻すときまで気づけません。ときどき、別の名前のデータベース（`restore_check`）に戻してみてください。動いているデータは変わりません。

1. 別の名前のデータベースに戻す（ファイル名は、書き出したものに変える）
   ```bash
   docker compose -f deploy/vision/compose.yml exec -T mongo mongorestore --archive --gzip \
     --nsInclude 'idea_discussion_db.*' --nsFrom 'idea_discussion_db.*' --nsTo 'restore_check.*' < idobata-20270101.archive.gz
   ```
   最後に「`0 document(s) failed to restore.`」と出ることを確かめます
2. テーマ・課題・解決策・会話の件数を、動いているデータと比べる
   ```bash
   docker compose -f deploy/vision/compose.yml exec -T mongo mongosh --quiet --eval '
     for (const name of ["idea_discussion_db", "restore_check"]) {
       const d = db.getSiblingDB(name);
       print(name, d.themes.countDocuments(), d.problems.countDocuments(), d.solutions.countDocuments(), d.chatthreads.countDocuments());
     }'
   ```
   書き出した後に増えた分だけ、`restore_check` のほうが少なくなります
3. 確かめ終わったら、`restore_check` を消す
   ```bash
   docker compose -f deploy/vision/compose.yml exec -T mongo mongosh --quiet restore_check --eval 'db.dropDatabase()'
   ```

### 戻す

**今のデータは、書き出した時点のものに置き換わります。** その後に書かれた意見や会話は消えるので、先に今のデータも書き出しておいてください。

1. 書き込みを止める
   ```bash
   docker compose -f deploy/vision/compose.yml stop idea-backend
   ```
2. データベースを戻す（`--drop` は、戻す前に、同じ名前のコレクションの今の中身を消す指定です）
   ```bash
   docker compose -f deploy/vision/compose.yml exec -T mongo mongorestore --archive --gzip --drop \
     --nsInclude 'idea_discussion_db.*' < idobata-20270101.archive.gz
   ```
3. 起動して、プロフィール画像を戻す
   ```bash
   docker compose -f deploy/vision/compose.yml up -d
   docker compose -f deploy/vision/compose.yml cp ./idobata-uploads-20270101/. idea-backend:/app/vision/idea-discussion/backend/uploads
   ```
4. 利用者画面と管理画面を開き、テーマと意見が見えることを確かめる

版を上げる前の状態に戻すときは、2 の前に、コードも元の版に戻してビルドし直します（`git switch` などで戻してから `docker compose -f deploy/vision/compose.yml build`）。新しい版が形を変えたデータは、前の版では読めないことがあるので、コードとデータの両方を戻してください。

## 研修や授業で使うとき

AI のチャットには回数制限があります。研修や授業では大勢が同じネットワーク（同じグローバル IP）から使うので、1 人ずつは細かく、IP ごとは大きく数えています。

- 1 人（IP と userId の組）は 1 分に 10 回まで。AI の返事を待ってから次を送る使い方なら、まず届きません
- 1 人の 1 日の上限は、既定ではありません。1 人が使う AI の量を抑えたいときは `RATE_LIMIT_CHAT_PER_USER_PER_DAY` を設定します（例: `50`）。最初に送ってから 24 時間で数え直します。エラーで AI の返事が返らなかった送信は数えません。返事が届く前に接続が切れた送信（利用者画面は 30 秒で待つのをやめます）も数えませんが、この場合は AI が使われ、発言も保存されます
- 1 つの IP からは 1 分に 600 回まで。300 人が 1 分に 2 回ずつ送っても届かない値です。それより大きな会で使うなら、`RATE_LIMIT_CHAT_PER_IP_PER_MINUTE` を大きくするか `0` にしてください
- 1 つの IP からの 1 日の上限は、既定ではありません。公開して誰でも使える形で運用していて、LLM の費用を抑えたいときは `RATE_LIMIT_CHAT_PER_IP_PER_DAY` を設定します

上限に当たると、利用者の画面には「メッセージの送信が多すぎます。しばらく待ってから送ってください。」（1 人の 1 日の上限では「1日に送れる回数の上限に達しました。最初に送ってから24時間たつと、また送れます。」）と出て、backend のログには `[RateLimit] RATE_LIMIT_CHAT_PER_IP_PER_MINUTE の上限（600）に達しました` のように、どの上限かが出ます。値を変えたら `docker compose -f deploy/vision/compose.yml up -d` でコンテナを作り直してください。

1 回の発言は 2,000 字までです。超えると、入力欄の下に知らせが出て送れません。この値は環境変数では変えられません。

### 回数制限と、LLM の費用の上限

回数制限は、1 人がループで送り続けるような事故と、管理者のパスワードの総当たりを防ぐためのものです。**LLM の費用の上限にはなりません。**

- 参加者の 1 回の送信で、LLM は 1 回ではなく、何回も呼ばれます。チャットの返事に 1 回、意見の抽出に 1 回、さらに抽出した意見ごとに、すべての重要論点と 1 回ずつ結び付けを判定します。重要論点が 6 つ、抽出が 2 件なら、1 回の送信で約 14 回です
- 1 回の送信の費用は、参考資料の量、会話の長さ、重要論点の数で変わります。1 人の 1 日の回数を決めても、金額は決まりません
- 1 人の回数は「IP と、ブラウザが作る ID の組」で数えます。別のブラウザを使うか IP が変われば、数え直しになります。記録は backend のメモリにあるので、再起動しても 0 に戻ります
- IP ごとの上限は研修を止めないために緩くしてあり、IP を変えれば逃れることもできます
- `compose.yml` を使わず、前段に別のプロキシ（自前の nginx、クラウドのロードバランサーなど）を置くときは、`.env` の `TRUST_PROXY` にその段数を設定してください。設定しないと全員が同じ IP に見え、IP ごとの上限がサイト全体の上限になります

費用の上限は、OpenRouter の API キーに付けてください。OpenRouter はキーごとに使える額の上限（Credit limit）と、日・週・月ごとのリセットを設定できます（[OpenRouter の API キーの説明](https://openrouter.ai/docs/guides/overview/auth/api-keys)）。上限に達すると、そのキーのリクエストは断られ、その間は全員の AI のチャットが止まります。研修の日に当たらない額にしておき、利用量は OpenRouter の画面で見てください。埋め込み（`python-service`）を使うなら、OpenAI のキーにも予算の上限を付けます。 システム設定で OpenRouter 以外に送っているときは、その送り先の予算や使用量の上限の仕組み（クラウドの予算のアラート、LLM ゲートウェイの上限など）で付けてください。

## 関係者だけに公開するとき（ログイン必須）

既定では、URL を知っている人は誰でも利用者画面を使えます。自治体や企業などの組織の中だけで使うときは、利用者画面を見るのにもログインを求められます。

1. 管理画面の「ユーザー管理」で、役割が「利用者画面の閲覧用（viewer）」のユーザーを作る
2. 管理画面の「サイト設定」で、「利用者画面の閲覧にログインを必須にする」にチェックを入れて「更新」を押す
3. 参加者に、1. のメールアドレスとパスワードを配る

ログインできるユーザーの役割は、次の 3 つです。

| 役割 | できること |
|---|---|
| `admin` | 管理画面のすべての操作 |
| `editor` | 管理画面へのログイン（管理用の API の多くは `admin` だけが使えるので、できることは限られます） |
| `viewer` | ログイン必須にした利用者画面へのログインだけ。管理画面にはログインできません |

ログイン必須の利用者画面には、`admin` と `editor` のアカウントでも入れます。

知っておいてほしいこと:

- ログインは入口を閉じるためのもので、参加者が誰かを見分けるものではありません。1 つの `viewer` のアカウントを全員に配れます。ログインした後は、今までどおり端末ごとの匿名の ID で区別します
- サイトの名前と説明（サイト設定）は、ログイン画面を出すために、ログインしなくても読めます。関係者以外に知られたくないことは書かないでください
- プロフィール画像（`/uploads`）は、ログイン必須にしても、URL を知っていれば見られます
- `JWT_EXPIRES_IN` の期間が過ぎると、参加者はログインし直す必要があります
- パスワードを変えても、すでにログインしている端末は、有効期間が切れるまで使えます。すぐに使えなくするには、そのユーザーを削除して作り直してください
- ログイン必須にした時点で開いていた画面は、次に API を呼んだときにログイン画面に変わります。それまでの間、つながっているリアルタイムの通知は届き続けます。ログイン必須をやめたときは、ログイン画面を出したままの端末ではページを読み込み直してもらってください
- 大勢が同じネットワークからログインするときは、パスワードの打ち間違いが重なって上限に当たることがあります。`RATE_LIMIT_LOGIN_FAILURES_PER_15_MINUTES` を大きくしてください

## うまく動かないとき

- **AI チャットで「エラーが発生しました」になる**: `docker compose -f deploy/vision/compose.yml logs idea-backend` を見てください。`404` なら、使っているモデルが接続先に無いか、提供が終わっています。システム設定の「用途ごとのモデル」か、テーマの「AI パイプライン」で選んだモデルを、今あるものに替えてください（OpenRouter なら [モデルの一覧](https://openrouter.ai/models) で確かめられます）。`401` なら、システム設定の API キーが違います。どちらも管理画面で直せば、コンテナを作り直す必要はありません
- **システム設定で API キーを保存できない、または「保存済みの API キーを復号できません」と出る**: `.env` の `SYSTEM_CONFIG_ENCRYPTION_KEY` が無いか、キーを保存した後に値が変わっています。値を直して `docker compose -f deploy/vision/compose.yml up -d` でコンテナを作り直してください。前の値が分からないときは、管理画面で API キーを入れ直します
- **管理画面にログインできない**: `JWT_SECRET` と `JWT_EXPIRES_IN` が設定されているかを確かめてください
- **チャットの応答が画面に出ない**: 前段のプロキシが WebSocket（`/socket.io`）を通しているかを確かめてください
- **プロフィール画像が表示されない**: `API_BASE_URL` が利用者画面の公開 URL になっているかを確かめてください
- **「埋め込み」「クラスタリング」が失敗する**: `docker compose -f deploy/vision/compose.yml --profile embedding logs python-service` を見てください。`PYTHON_SERVICE_API_KEY is not set` なら、`.env` に `PYTHON_SERVICE_API_KEY` を設定していません。`401` なら、idea-backend と python-service で値が違います（`.env` を直した後に、コンテナを作り直していないときも起きます）
