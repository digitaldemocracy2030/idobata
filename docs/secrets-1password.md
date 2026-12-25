# 秘密の値を 1Password から渡す（任意）

1Password を使っている人が、`JWT_SECRET` などの値を `.env` に書かずに、いどばたビジョンを動かすための手順です。**1Password を使わない人は、この手順は要りません。** `.env` に値を書く、いつもの方法で動きます。

[1Password CLI](https://www.1password.dev/cli/get-started) の `op run` で、起動するときだけ値を渡します。ファイルに書くのは、値の置き場所（`op://…`）だけです。

## LLM の API キー

LLM の API キーは、もともと `.env` には書きません。1Password からコピーして、管理画面の「システム設定」に貼って保存してください。`SYSTEM_CONFIG_ENCRYPTION_KEY` で暗号化して、データベースに保存します。1Password でキーを替えたときは、管理画面でも入れ直します。

## `.env` の秘密の値

1.  1Password に項目を作り（例: 保管庫 `Private` の `idobata`）、次の 2 つのフィールドに値を入れます。すでに動かしている環境では、**今の `.env` と同じ値**を入れてください。`SYSTEM_CONFIG_ENCRYPTION_KEY` を変えると、保存済みの API キーを読めなくなります。
    - `JWT_SECRET`: `openssl rand -hex 32` で作った値
    - `SYSTEM_CONFIG_ENCRYPTION_KEY`: `openssl rand -base64 32` で作った値

2.  リポジトリの root に `op.env` を作り、値の置き場所を書きます（Git の管理からは外してあります）。
    ```bash
    JWT_SECRET=op://Private/idobata/JWT_SECRET
    SYSTEM_CONFIG_ENCRYPTION_KEY=op://Private/idobata/SYSTEM_CONFIG_ENCRYPTION_KEY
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

## 注意

- **`docker compose up` には、毎回 `op run` を付けてください。** 忘れると、`The "JWT_SECRET" variable is not set` という警告が出て、値が空のままコンテナが作り直されます。ログインや API キーの読み出しが失敗するので、`op run` を付けて起動し直してください。データは消えません。
- `op://…` は、`.env` ではなく `op.env` に書いてください。`.env` に書いて `op run` を忘れると、`op://…` という文字そのものが `JWT_SECRET` になり、ログインのトークンを偽造されるおそれがあります。
- 値は、動いているコンテナの環境変数には入ります。サーバーで Docker を操作できる人は、`docker inspect` で読めます。

## モデルの比較のスクリプト

開発者向けの `scripts/modelEval/run.ts` は、OpenRouter のキーを環境変数で受け取ります。これも `op run` で渡せます。**実行のたびに、接続先の検証用 DB を空にします。** 詳しくは、スクリプトの冒頭を見てください。

```bash
cd vision/idea-discussion/backend
export MODEL_EVAL_MONGODB_URI=mongodb://localhost:27017/idobata_model_eval
export OPENROUTER_EVAL_API_KEY=op://Private/openrouter-eval/credential   # 値ではなく、置き場所
op run -- npx tsx scripts/modelEval/run.ts --stage linking
```
