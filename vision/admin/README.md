# いどばた管理画面

## システム概要

いどばた管理画面は、いどばたプラットフォームの管理機能を提供するウェブアプリケーションです。このアプリケーションを通じて、管理者はテーマの作成・編集・削除などの操作を行うことができます。

管理画面は React と TypeScript で構築されており、バックエンドとの通信には RESTful API を使用しています。認証システムにより、許可された管理者のみがアクセスできるようになっています。

## 技術スタック

- フロントエンド: React, TypeScript, Tailwind CSS
- バックエンド: Node.js, Express, MongoDB
- 認証: JWT (JSON Web Tokens)

## 初期セットアップ

### 前提条件

- Node.js (v14 以上)
- npm または yarn
- MongoDB (バックエンドで使用)

### インストール手順

1. リポジトリをクローン

```
git clone [リポジトリURL]
```

2. 依存関係のインストール

```
cd admin
npm install
```

3. 開発サーバーの起動

```
npm run dev
```

## 初期管理ユーザーの作成方法

最初の管理者は、管理者が 1 人もいないときだけ作れます。作るには、バックエンドの環境変数 `ADMIN_BOOTSTRAP_TOKEN` に長いランダムな文字列（例: `openssl rand -hex 32` の出力）を設定し、同じ値を「セットアップ用トークン」として送ります。トークンを知らない人が、運営者より先に管理者を作れないようにするためです。`setup.sh` で構築した環境では、`setup.sh` がこの値を生成して `.env` に書き込み、完了時に表示します。

### 管理画面から作る

1. `.env` に `ADMIN_BOOTSTRAP_TOKEN` を設定し、バックエンドを起動します（設定を変えたときは `docker compose up -d` でコンテナを作り直します）。
2. 管理画面を開くと、初期セットアップの画面が表示されます。名前・メールアドレス・パスワードと、「セットアップ用トークン」に `ADMIN_BOOTSTRAP_TOKEN` の値を入力します。

### API で作る

```bash
curl -X POST http://localhost:3000/api/auth/initialize \
  -H "Content-Type: application/json" \
  -H "x-admin-bootstrap-token: ADMIN_BOOTSTRAP_TOKEN の値" \
  -d '{"email":"admin@example.com","password":"SecurePassword123","name":"Admin User"}'
```

`ADMIN_BOOTSTRAP_TOKEN` が空のときは `403`、トークンが違うときは `401` が返り、管理者は作られません。管理者が既にいるときも `403` が返ります。

セキュリティ上の理由から、実際の運用では必ず強力なパスワードを設定してください。最初の管理者を作り終えたら、`.env` の `ADMIN_BOOTSTRAP_TOKEN` を空に戻し、`docker compose up -d` でコンテナを作り直してください。

## 機能概要

### 認証機能

- ログイン/ログアウト
- セッション管理
- 権限管理

### テーマ管理

- テーマの一覧表示
- テーマの作成
- テーマの編集
- テーマの削除
- 意見（課題・解決策）の確認と、1件ずつの非公開・元に戻す操作
- 管理者が確かめてから意見を公開する設定と、確認待ちの意見をまとめて公開する操作

### その他の機能

- ダッシュボード: システム全体の状態を確認
- ユーザー管理: 管理者ユーザーの管理（予定）

## 開発ガイド

### プロジェクト構造

```
admin/
├── public/          # 静的ファイル
├── src/             # ソースコード
│   ├── components/  # UIコンポーネント
│   ├── contexts/    # Reactコンテキスト
│   ├── pages/       # ページコンポーネント
│   ├── services/    # APIサービス
│   └── ...
└── ...
```

### shadcn/ui コンポーネントの追加

shadcn の CLI はプロジェクトの依存に含めていません。コンポーネントを追加するときは、`admin/` ディレクトリで `npx` を使って CLI を実行してください。

```bash
cd admin
# 追加される内容を事前に確認する
npx shadcn@4 add badge --dry-run
# コンポーネントを追加する（src/components/ui/ に生成される）
npx shadcn@4 add badge
```

- CLI は `components.json` を読み、Tailwind v3・`new-york` スタイル向けのコンポーネントを生成します
- 4 系での動作を確認しているため、メジャーバージョンを `@4` に固定しています

### 認証の仕組み

認証は JWT (JSON Web Tokens) を使用しています。ログイン時にサーバーからトークンを取得し、それをローカルストレージに保存します。その後の API 通信ではこのトークンを Authorization ヘッダーに含めることで認証を行います。

ログアウト時には、ローカルストレージからトークンを削除し、認証状態をクリアします。
