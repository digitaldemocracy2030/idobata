# Idobata プロジェクト - 開発環境構築手順

## 重要なドキュメント

- [プロジェクト概要](./README.md)
- [開発環境構築ガイド](./development-setup.md) (開発者向け、本ドキュメント)
- [本番環境で動かす](./production-setup.md) (いどばたビジョンをホスティングする人向け)
- [コントリビューションガイド](./CONTRIBUTING.md) (開発者向け)

このドキュメントでは、**いどばたビジョン**（`vision/`）の開発環境を Docker Compose を使用してセットアップし、実行する方法について説明します。**いどばた政策**は [idobata-policy](https://github.com/digitaldemocracy2030/idobata-policy) に分けました。以前の `policy/` で動かしていた環境の移し方も、そちらの[開発環境構築ガイド](https://github.com/digitaldemocracy2030/idobata-policy/blob/main/docs/development-setup.md)にあります。

> まず手早く動かしたい方は、後述の [クイックスタート（お試し最小構成）](#クイックスタートお試し最小構成) を参照してください。OpenRouter の API キーだけで「いどばたビジョン」を起動できます。

## プロジェクト構成

このプロジェクトは以下のコンポーネントで構成されています：

- **vision/frontend**: いどばたビジョンのユーザー画面（React + TypeScript / Vite）
- **vision/idea-discussion/backend**: いどばたビジョンのバックエンド（Node.js / Express）
- **vision/admin**: いどばたビジョンの管理画面（React + TypeScript）
- **vision/python-service**: 埋め込み生成のための Python サービス
- **MongoDB**: いどばたビジョンのデータベース

## クイックスタート（お試し最小構成）

「とりあえずクローンして動かしてみたい」場合の最短手順です。**いどばたビジョンは OpenRouter の API キーさえあれば動かせます。**

1.  `.env` を用意する:
    ```bash
    cp .env.template .env
    ```
    最低限、以下の 2 つを設定すれば「いどばたビジョン」は動作します。
    - `JWT_SECRET`: 任意の強いランダム文字列（例: `openssl rand -hex 32` の出力）
    - `SYSTEM_CONFIG_ENCRYPTION_KEY`: 管理画面で登録した API キーを暗号化して保存するための鍵。32 バイトの Base64 の文字列（例: `openssl rand -base64 32` の出力）

    1Password を使っている人は、この 2 つを `.env` に書かずに渡すこともできます（任意。[秘密の値を 1Password から渡す](./secrets-1password.md)）。その場合は、この文書の `docker compose … up` のすべてに、`op run --env-file=op.env --` を前に付けて実行してください。

    LLM の API キーは `.env` には書かず、起動した後に管理画面で登録します（手順 4）。`OPENROUTER_API_KEY`・`OPENAI_API_KEY` などの LLM・埋め込みの変数は、空のままにしてください。値があると、初めて起動したときに 1 回だけシステム設定に取り込みます（`.env.template` の見本の値が残っていると、それも本物のキーとして取り込みます）。

    管理画面にログインする最初の管理者を作るために、もう 1 つ設定します。
    - `ADMIN_BOOTSTRAP_TOKEN`: 最初の管理者を作るときだけ使うトークン（例: `openssl rand -hex 32` の出力）

2.  いどばたビジョンを起動する:
    ```bash
    docker compose up --build -d frontend idea-backend mongo admin
    ```

3.  管理者ユーザーを作成する（管理画面ログイン用）:
    `x-admin-bootstrap-token` ヘッダーに、`.env` の `ADMIN_BOOTSTRAP_TOKEN` と同じ値を付けて送ります。
    ```bash
    curl -X POST http://localhost:3000/api/auth/initialize \
      -H "Content-Type: application/json" \
      -H "x-admin-bootstrap-token: .env の ADMIN_BOOTSTRAP_TOKEN の値" \
      -d '{"email":"admin@example.com","password":"SecurePassword123","name":"Admin User"}'
    ```
    作り終えたら、`.env` の `ADMIN_BOOTSTRAP_TOKEN` を空に戻し、`docker compose up -d idea-backend` でコンテナを作り直してください。

4.  LLM の接続先を登録する:
    管理画面（[http://localhost:5175](http://localhost:5175)）に、上記で作成したアカウントでログインし、「システム設定」を開きます。「LLM プロバイダー」で OpenRouter を選び、[OpenRouter](https://openrouter.ai/) で取得した API キーを入れて、横の「保存」を押します。「用途ごとのモデル」は空欄のままで、処理ごとの既定のモデルを使います。OpenRouter 以外の接続先や、埋め込みの設定は、[本番環境で動かす](./production-setup.md) の「4. 管理画面で LLM の接続先を登録する」を見てください。

5.  ブラウザで触ってみる:
    - ユーザー画面: [http://localhost:5173](http://localhost:5173)
    - 管理画面: [http://localhost:5175](http://localhost:5175)

6.  テーマからお題（重要論点）が表示されるまでの流れ:
    1. 管理画面でテーマを作成し、**アクティブ化**する
    2. ユーザー画面でそのテーマにチャットで意見を投稿する
    3. 管理画面の **「重要論点生成」** ボタンを押す（テーマ作成だけでは生成されません）
    4. 生成された重要論点がユーザー画面に表示される
    - より詳しい操作手順は [vision/idea-discussion/README.md](../vision/idea-discussion/README.md) を参照してください。

> **AI チャットが 500 エラーになる場合**：利用する LLM モデルが提供終了している可能性があります。管理画面のシステム設定の「用途ごとのモデル」で、利用可能なモデルに差し替えてください（詳細は [トラブルシューティング](#トラブルシューティング)）。

## 前提条件

- **Docker:** お使いのオペレーティングシステム用の Docker Desktop（または Docker Engine + Docker Compose）をインストールしてください。[https://www.docker.com/get-started](https://www.docker.com/get-started)
- **リポジトリのクローン:** まず、プロジェクトリポジトリをクローンします。
  ```bash
  git clone <your-repository-url>
  cd idobata
  ```

## セットアップ

### 共通のセットアップ

1.  **`.env` ファイルの作成:**
    テンプレートファイル `.env.template` をコピーして `.env` という名前の新しいファイルを作成します。
    ```bash
    cp .env.template .env
    ```

### Idea Discussion セットアップ

`idea-discussion` を実行するために必要な設定です。

1.  **`.env` ファイルの設定:**
    `.env` ファイルを編集し、以下の変数を設定してください。
    - `JWT_SECRET`: 管理画面の認証に使う秘密鍵（**必須**。例: `openssl rand -hex 32`）
    - `SYSTEM_CONFIG_ENCRYPTION_KEY`: 管理画面で登録した API キーを暗号化する鍵（**必須**。32 バイトの Base64 の文字列。例: `openssl rand -base64 32`）。後から変えると、保存済みの API キーを読めなくなります
    - `IDEA_FRONTEND_API_BASE_URL`: フロントエンドがアクセスするバックエンド API の URL（通常は `http://localhost:3000`）

2.  **「埋め込み」「クラスタリング」を使う場合（任意）:**
    管理画面の「埋め込み」「クラスタリング」は、`python-service` を使います。`python-service` を起動し（`docker compose up --build -d python-service`）、管理画面のシステム設定の「埋め込み」で接続先を登録してください（「埋め込みも LLM と同じプロバイダーを使う」を選ぶこともできます）。
    - `python-service` は、idea-backend だけが呼ぶ内部のサービスです。`/api/*` には `x-service-key` ヘッダーで共有の鍵（`PYTHON_SERVICE_API_KEY`）を求めます。
    - `docker-compose.yml` は、同じ `PYTHON_SERVICE_API_KEY` を idea-backend と python-service の両方に渡します。`.env` で空のままなら、開発用の値が入るので、設定しなくても動きます。
    - デバッグ用のポート 8000 は、`127.0.0.1` にだけ公開しています。手で `curl` するときは、`-H "x-service-key: local-dev-python-service-key"` を付けてください（`.env` で値を設定したときは、その値）。

3.  **使用する LLM モデルについて:**
    LLM の接続先とモデルは、管理画面のシステム設定で決めます（`.env` の `LLM_MODEL` などは、v1.0 から移すときに 1 回だけ取り込むためのもので、その後は読みません）。「用途ごとのモデル」は 3 つあり、OpenRouter では空欄の用途に処理ごとの既定のモデルを使います。
    - 標準: チャット・重要論点の生成・レポートなど
    - 上位: 意見（課題・解決策）の抽出と、意見と重要論点の結び付け
    - 図表: ビジュアルレポート

    接続先の種類を切り替えると、用途ごとのモデルと埋め込みのモデルの欄は空になります。埋め込みのモデルの決め方と、変えた後の作り直しは、[本番環境で動かす](./production-setup.md) の「4. 管理画面で LLM の接続先を登録する」を見てください。

## 開発環境の実行

### 全サービスの起動

すべてのサービスを同時に起動する場合：

```bash
docker compose up --build -d
```

### Idea Discussion の起動

ルートレベルのフロントエンドと idea-discussion のバックエンド、および MongoDB を起動する場合：

```bash
# 必要なセットアップ: Idea Discussion セットアップ
docker compose up --build -d frontend idea-backend mongo admin
```

## アプリケーションへのアクセス

- **Idea Discussion フロントエンド:** [http://localhost:5173](http://localhost:5173)
- **管理画面:** [http://localhost:5175/](http://localhost:5175/)
  - 管理者作成の設定が必要です。[../vision/admin/README.md](../vision/admin/README.md)

## トラブルシューティング

- **AI チャットが応答しない / 500 エラーになる**
  利用中の LLM モデルが OpenRouter で提供終了していると `404 No endpoints found` となり、チャットや論点抽出など AI 機能全体が失敗します。管理画面のシステム設定の「用途ごとのモデル」か、テーマの「AI パイプライン」で選んだモデルを、[OpenRouter で現在利用可能なモデル](https://openrouter.ai/models) に変更してください。
  ダッシュボードに「LLM の API キーが設定されていません。」と出るときは、システム設定で API キーを登録していません。キーを保存できないときは、`.env` の `SYSTEM_CONFIG_ENCRYPTION_KEY` を確かめ、`docker compose up -d idea-backend` でコンテナを作り直してください。
- **`docker compose up` で、コンテナの名前やポートがぶつかる**
  `docker-compose.yml` は、コンテナの名前（`idea-backend-dev`・`mongo-dev` など）とホストのポート（3000・5173・5175・27017）を決めています。同じマシンで、別に clone したものを同時に動かすことはできません。先に動かしている方を `docker compose down` で止めてください。

## ログの表示

実行中の全サービスのログを表示するには:

```bash
docker compose logs -f
```

特定のサービス（例: `idea-backend`）のログを表示するには:

```bash
docker compose logs -f idea-backend
```

## 環境の停止

実行中のサービスを停止し、コンテナ、ネットワークを削除するには（名前付きボリューム `mongo_data` は保持されます）:

```bash
docker compose down
```

名前付きボリューム `mongo_data` も含めて削除する（すべてのデータベースデータが削除されます）には:

```bash
docker compose down -v
```

## 開発ワークフロー

- ローカルのエディタでフロントエンドまたはバックエンドのプロジェクトのコードを編集します。
- 変更は自動的に以下をトリガーするはずです:
  - フロントエンドコンテナ (Vite): Hot Module Replacement (HMR)
  - `idea-backend` コンテナ (`nodemon`): サーバーの再起動
- HMR が自動的に適用されない場合は、ブラウザをリフレッシュしてフロントエンドの変更を確認してください。
- `package.json` ファイルを変更した場合は、特定のサービスのイメージを再ビルドする必要があるかもしれません:
  ```bash
  # 特定のサービスを再ビルドして再起動
  docker compose build <service_name> # 例: docker compose build idea-backend
  docker compose up -d --no-deps <service_name>
  ```
  または、単に `docker compose up --build -d` を再度実行します。
