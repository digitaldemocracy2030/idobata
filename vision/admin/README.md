# いどばた管理画面

## システム概要

いどばた管理画面は、いどばたプラットフォームの管理機能を提供するウェブアプリケーションです。このアプリケーションを通じて、管理者はテーマの作成・編集・削除などの操作を行うことができます。

管理画面は React と TypeScript で構築されており、バックエンドとの通信には RESTful API を使用しています。認証システムにより、許可された管理者のみがアクセスできるようになっています。

## 技術スタック

- フロントエンド: React, TypeScript, Tailwind CSS
- バックエンド: Node.js, Express, MongoDB
- 認証: JWT (JSON Web Tokens)

## 初期セットアップ

通常は Docker Compose でまとめて起動します（[../../docs/development-setup.md](../../docs/development-setup.md) を参照）。この管理画面のみを個別に起動する場合の手順は以下のとおりです。

### 前提条件

- Node.js (v20 以上)
- npm
- いどばたビジョンのバックエンド（`vision/idea-discussion/backend`）と MongoDB が起動していること

### インストール手順

1. リポジトリをクローン

```
git clone [リポジトリURL]
```

2. 依存関係のインストール

```
cd vision/admin
npm install
```

3. 開発サーバーの起動（既定ポート: 5175）

```
npm run dev
```

## 初期管理ユーザーの作成方法

初期管理ユーザーを作成するには、まずバックエンドの環境変数 `ADMIN_BOOTSTRAP_TOKEN` に長いランダムな文字列（例: `openssl rand -hex 32` の出力）を設定します。そのうえで、同じ値を `x-admin-bootstrap-token` ヘッダーに付けて、以下のコマンドを実行してください。`ADMIN_BOOTSTRAP_TOKEN` が空のときや、ヘッダーの値が違うときは作れません。これは過渡期的な措置であり、本番環境では別の方法でユーザー管理を行うことを推奨します。

```bash
curl -X POST http://localhost:3000/api/auth/initialize -H "Content-Type: application/json" -H "x-admin-bootstrap-token: ADMIN_BOOTSTRAP_TOKEN の値" -d '{"email":"admin@example.com","password":"SecurePassword123","name":"Admin User"}'
```

作り終えたら、`ADMIN_BOOTSTRAP_TOKEN` を空に戻してください。

このコマンドは、以下の情報を持つ管理者ユーザーを作成します：

- メールアドレス: admin@example.com
- パスワード: SecurePassword123
- 名前: Admin User

セキュリティ上の理由から、実際の運用では必ず強力なパスワードを設定してください。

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

### その他の機能

- ダッシュボード: システム全体の状態を確認
- ユーザー管理: 管理者ユーザーの管理（予定）

## 開発ガイド

### プロジェクト構造

```
vision/admin/
├── public/          # 静的ファイル
├── src/             # ソースコード
│   ├── components/  # UIコンポーネント
│   ├── contexts/    # Reactコンテキスト
│   ├── pages/       # ページコンポーネント
│   ├── services/    # APIサービス
│   └── ...
└── ...
```

### 認証の仕組み

認証は JWT (JSON Web Tokens) を使用しています。ログイン時にサーバーからトークンを取得し、それをローカルストレージに保存します。その後の API 通信ではこのトークンを Authorization ヘッダーに含めることで認証を行います。

ログアウト時には、ローカルストレージからトークンを削除し、認証状態をクリアします。
