# 重要論点の生成方式の比較（issue #277）

既存方式（課題の全件を LLM に渡して6個作る）と、意見のクラスタリングから論点を作る3方式を、同じテーマのデータで比べるスクリプトです。本番の生成処理（`idea-discussion/backend/workers/questionGenerator.ts`）は変更しません。

| 方式 | 内容 |
|---|---|
| A. 広聴AI方式 | 埋め込み → UMAP（2次元）→ KMeans → 重心を Ward 法で統合 |
| B. 埋め込みに直接 Ward 法 | 乱数を使わず、実行ごとに結果が変わらない |
| C. HDBSCAN | UMAP（5次元）→ HDBSCAN。どこにも入らない意見を外す |

どの方式も、書き手が k 人（既定 3）未満のクラスタは論点にしません。

## 使い方

`python-service/experiments` で、`PYTHONPATH=.:..` を付けて実行します（方式 A は本番の `app/question_clustering.py` を使うため）。

```bash
pip install -r question_clustering/requirements-experiment.txt

# 1. 意見を埋め込み、3方式でクラスタに分ける（candidates_<方式>.json と stability.json を出力）
python -m question_clustering.run prepare <export.json> <出力ディレクトリ> --text first --scope problems

# 2. 各候補の論点文を作り、questions_<方式>.json に保存する
#    形式: [{"label": 候補の label, "question": "論点文"}]
#    candidates_<方式>.json の prompt と representatives を LLM に渡して作る

# 3. 既存方式と比べた表を report.md に出力する
python -m question_clustering.run evaluate <export.json> <出力ディレクトリ> --text first --scope problems

# 4.（任意）埋め込みモデルによる分け方の違いを、架空のデータセットで確かめる
#    ruri と openrouter の両方で prepare したあと、正解の話題（expectedTopics）とあわせて一致度を出す
OPENROUTER_API_KEY=... python -m question_clustering.run prepare <架空のデータセット.json> <出力ディレクトリ> --text first --scope problems --embedder openrouter
python -m question_clustering.run agreement <架空のデータセット.json> <出力ディレクトリ> --text first --scope problems

# テスト
pytest question_clustering
```

- `<export.json>` は管理画面の「テーマのエクスポート」で書き出したファイルです。
- `--scope problems` は課題だけでクラスタに分けて論点を作り、解決策は `evaluate` で最も近い論点に割り当てます（課題と解決策が別のクラスタに分かれ、ほぼ同じ論点が2つできるのを避けるため）。既定の `all` は課題と解決策をまとめて分けます。結果は `<出力ディレクトリ>/<scope>-<text>-<embedder>/` に出力します。
- `--text first` は意見文の最初の1文だけを埋め込みます（後半の「この課題は、ユーザーが…」という経緯の説明を除くため）。`full` は全文を埋め込みます。
- 埋め込みは既定で手元のモデル（`cl-nagoya/ruri-v3-310m`）で行い、外部の API に意見を送りません。`--embedder openrouter` は本番の既定のモデル（`openai/text-embedding-3-small`）で埋め込みますが、意見を外部に送るため、架空のデータセットにだけ使ってください。
- `agreement` は、ruri と openrouter の分け方の一致度と、それぞれと正解の話題との一致度を、調整ランド指数（ARI）で `agreement-<scope>-<text>.md` に出力します。正解の話題は、データセットの `expectedTopics`（意見の ID → 話題の名前）から読みます。
- 出力ディレクトリはリポジトリの外に置いてください。参加者の意見を含むため、結果をコミットしないでください。

## 指標

`metrics.py` の冒頭を参照してください。根拠の数え方が方式によって違う（既存方式: 関連度 0.8 以上の紐付け、クラスタ方式: クラスタへの所属）ため、各意見を埋め込みが最も近い論点に割り当てる「共通の物差し」でも並べます。割り当ての下限は、既存方式の紐付けの類似度の中央値です。
