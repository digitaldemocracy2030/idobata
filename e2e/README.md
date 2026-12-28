# E2E テスト

本番用の構成（`deploy/vision/compose.yml`）をそのまま起動し、会を開く人と参加者のいつもの手順（[手引き](../docs/hosting-a-session.md)の流れ）を、ブラウザで最初から最後まで通します。違うのは、LLM と埋め込みの代わりに `fake-llm.mjs` が答えることだけです。API キーも費用も要りません。

```bash
npm ci
npx playwright install --only-shell chromium   # 初回だけ
npm run e2e
```

- Docker（Compose 2.24.4 以上）が要ります。`.env` は使いません
- 開発用の環境とは別のコンテナ・データベース・ポート（18580 と 18581）を使い、終わると消します
- `KEEP=1 npm run e2e` で、終わった後も環境を残します。次のコマンドで消せます
  `docker compose -f deploy/vision/compose.yml -f e2e/compose.e2e.yml down --volumes`
- 落ちたら `e2e/playwright-report/`（操作の記録と画面）と `e2e/test-results/compose.log`（各サービスのログ）を見ます。CI では、同じものが実行結果の Artifacts に入ります

## 確かめること

セットアップとログイン、LLM の接続の設定、テーマと参考資料、会話と意見の抽出、重要論点の生成・公開・意見との結び付け、論点まとめ・意見まとめ・イラスト要約・その他の意見、「気になる」と意見への反応、埋め込み・検索・クラスタリング、終了、ログイン必須。途中で画面の JavaScript の例外か API の 5xx が 1 つでも起きたら、失敗にします。

## 確かめないこと

- AI の答えの質と、プロンプトを変えた影響（偽の LLM は、プロンプトの目印だけを見て決まった形で答えます）
- 本物の接続先（OpenRouter・Azure OpenAI）との通信
- 前の版のデータからの移行
- Safari と Firefox

## 直すとき

- **いつもの手順だけを置く。** 細かい条件や拒否の確認は、速い `vision/idea-discussion/backend/tests/integration/` に書きます
- **LLM を呼ぶ処理を足したら `fake-llm.mjs` に答え方を足す。** 見分けられない呼び出しには 400 を返すので、忘れるとテストが落ちます
- **固定の時間を待たない。** 裏で進む処理は、`expect(...).toPass()` で結果が出るまで待ちます
- **やり直し（retries）で通さない。** 時々落ちるテストは、原因を直します
