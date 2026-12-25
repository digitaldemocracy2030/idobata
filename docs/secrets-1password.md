# 秘密の値を 1Password から渡す（任意）

1Password を使っている人が、`JWT_SECRET` などの値を `.env` に書かずに、いどばたビジョンを動かすための手順です。**1Password を使わない人は、この手順は要りません。** `.env` に値を書く、いつもの方法で動きます。

[1Password CLI](https://www.1password.dev/cli/get-started) の `op run` で、起動するときだけ値を渡します。ファイルに書くのは、値の置き場所（`op://…`）だけです。

## 使うかどうかの判断

使うかどうかは、動かす人がそれぞれ決めて構いません。

- **良い点**: `.env` に秘密の値そのものが残りません。サーバーやパソコンのファイルを読み取る攻撃を受けたり、`.env` を誤って共有したりしても、そこから値が漏れるのを防げます。
- **防げないこと**: 動いているコンテナの環境変数には値が入ります。サーバーでコマンドを実行できる攻撃者や、環境変数まで読める攻撃者からは守れません。
- **かかる手間と費用**: 1Password の契約（有料）が要ります。起動や更新のたびに `op run` を付け、サーバーではトークンも貼ります。

`.env` に書いて使うのは広く行われている方法で、多くの場合は許容できる範囲だと考えています。すでに 1Password を契約している人や、ファイルからの漏えいをより減らしたい人には、この手順が向いています。この手順のためだけに契約する必要はありません。

`.env` を使うときは、次のことに気を付けてください。

- Git にコミットしない（`.gitignore` に入れてあります）。チャットや画面共有にも出さない
- サーバーでは `chmod 600 .env` を実行し、ほかの利用者が読めないようにする
- LLM の API キーには、利用額の上限を付ける

## LLM の API キー

LLM の API キーは、もともと `.env` には書きません。1Password からコピーして、管理画面の「システム設定」に貼って保存してください。`SYSTEM_CONFIG_ENCRYPTION_KEY` で暗号化して、データベースに保存します。1Password でキーを替えたときは、管理画面でも入れ直します。

## `.env` の秘密の値

1.  1Password に項目を作り（例: 保管庫 `idobata` の `dev`）、次の 2 つの名前の欄を足して値を入れます。すでに動かしている環境では、**今の `.env` と同じ値**を入れてください。`SYSTEM_CONFIG_ENCRYPTION_KEY` を変えると、保存済みの API キーを読めなくなります。
    - `JWT_SECRET`: `openssl rand -hex 32` で作った値
    - `SYSTEM_CONFIG_ENCRYPTION_KEY`: `openssl rand -base64 32` で作った値

2.  リポジトリの root に `op.env` を作り、値の置き場所を書きます（Git の管理からは外してあります）。
    ```bash
    JWT_SECRET=op://idobata/dev/JWT_SECRET
    SYSTEM_CONFIG_ENCRYPTION_KEY=op://idobata/dev/SYSTEM_CONFIG_ENCRYPTION_KEY
    ```
    置き場所は `op://保管庫/項目/欄の名前` です。`does not have a field` と出るときは、欄の名前が違います。次のコマンドで、値を出さずに置き場所の一覧を見られます。
    ```bash
    op item get dev --vault idobata --format json | grep '"reference"'
    ```

3.  `.env` では、この 2 つを次のように書き換えます。ほかの変数は、そのままで構いません。
    ```bash
    JWT_SECRET=${JWT_SECRET}
    SYSTEM_CONFIG_ENCRYPTION_KEY=${SYSTEM_CONFIG_ENCRYPTION_KEY}
    ```

4.  `docker compose up` の前に、`op run --env-file=op.env --` を付けて起動します。
    ```bash
    # 開発環境
    op run --env-file=op.env -- docker compose up --build -d frontend idea-backend mongo admin

    # 本番環境
    op run --env-file=op.env -- docker compose -f deploy/vision/compose.yml up -d --build
    ```

`PYTHON_SERVICE_API_KEY` なども、同じように `op.env` と `.env` の両方に書けば渡せます。`ADMIN_BOOTSTRAP_TOKEN` は、最初の管理者を作るときだけ使って空に戻すので、いつもの手順で `.env` に書いて構いません。

## サーバーで使うとき

1Password のアプリが無いサーバーでは、[サービスアカウント](https://www.1password.dev/service-accounts/get-started)を使います。決めた保管庫だけを読める、サーバー用のアカウントです。

1.  いどばた用の保管庫を作り、上の項目を入れます。最初からある `Private` などの保管庫は、サービスアカウントでは読めません。
2.  1Password の Web の画面でサービスアカウントを作ります。使える保管庫はいどばた用の 1 つだけ、権限は読み取りだけにします。最後に出るトークンは一度しか表示されないので、自分用の保管庫に保存します。
3.  サーバーのターミナルでトークンを渡してから、手順 4 のコマンドで起動します。
    ```bash
    # 実行してからトークンを貼り、Enter を押す（貼った文字は表示されません）
    read -rs OP_SERVICE_ACCOUNT_TOKEN && export OP_SERVICE_ACCOUNT_TOKEN
    ```

トークンは、ターミナルを閉じると消えます。`.env` や `.bashrc` に書くと、秘密の値を平文で置くのと変わらなくなります。

## 注意

- **`docker compose up` には、毎回 `op run` を付けてください。** 忘れると、`The "JWT_SECRET" variable is not set` という警告が出て、値が空のままコンテナが作り直されます。ログインや API キーの読み出しが失敗するので、`op run` を付けて起動し直してください。データは消えません。
- `op://…` は、`.env` ではなく `op.env` に書いてください。`.env` に書いて `op run` を忘れると、`op://…` という文字そのものが `JWT_SECRET` になり、ログインのトークンを偽造されるおそれがあります。
- 値は、動いているコンテナの環境変数には入ります。サーバーで Docker を操作できる人は、`docker inspect` で読めます。

## モデルの比較のスクリプト

開発者向けの `scripts/modelEval/run.ts` は、OpenRouter のキーを環境変数で受け取ります。これも `op run` で渡せます。**実行のたびに、接続先の検証用 DB を空にします。** 詳しくは、スクリプトの冒頭を見てください。Docker の外で動かすので、先に Node.js を入れ、リポジトリの root で `npm ci` を実行しておきます。

```bash
cd vision/idea-discussion/backend
export MODEL_EVAL_MONGODB_URI=mongodb://localhost:27017/idobata_model_eval
export OPENROUTER_EVAL_API_KEY=op://idobata/openrouter-eval/credential   # 値ではなく、置き場所
op run -- npx tsx scripts/modelEval/run.ts --stage linking
```
