"""
手元の埋め込みモデルで、意見と論点の文を埋め込む

目的: 重要論点の生成方式を比べる実験（issue #277）で、参加者の意見を外部の API に送らずに埋め込む。
モデル: cl-nagoya/ruri-v3-310m（日本語の文埋め込み。初回はモデルを Hugging Face からダウンロードする）。
接頭辞: ruri-v3 は用途ごとに接頭辞を付ける前提で学習されている。
      - クラスタリング: 「トピック: 」
      - 論点（問い）と意見の近さ（共通の物差し）: 論点に「検索クエリ: 」、意見に「検索文書: 」
OpenRouterEmbedder: 本番の python-service と同じく、OpenRouter 経由のモデル（既定は openai/text-embedding-3-small）で
      埋め込む。比較に使った手元のモデルと本番のモデルとで、分け方がどれだけ違うかを確かめるために使う。
      参加者の意見を外部に送ることになるため、架空のデータにだけ使う。
注意: sentence-transformers と torch は重いので、本番の requirements には入れず requirements-experiment.txt に置く。
"""

import os

import numpy as np

MODEL_NAME = "cl-nagoya/ruri-v3-310m"

CLUSTERING_PREFIX = "トピック: "
QUERY_PREFIX = "検索クエリ: "
DOCUMENT_PREFIX = "検索文書: "


class LocalEmbedder:
    """sentence-transformers のモデルを1度だけ読み込み、接頭辞を付けて埋め込む"""

    def __init__(self, model_name: str = MODEL_NAME):
        # 読み込みに時間がかかるため、実際に埋め込むときまで import しない
        from sentence_transformers import SentenceTransformer

        self._model = SentenceTransformer(model_name)

    def encode(self, texts: list[str], prefix: str) -> np.ndarray:
        """各文の先頭に prefix を付けて埋め込み、長さ1に正規化したベクトルを返す"""
        return self._model.encode(
            [prefix + text for text in texts],
            normalize_embeddings=True,
            show_progress_bar=False,
        )


# OpenRouter の API の接続先（python-service の get_openai_client と同じ）
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"

# 1回の API 呼び出しで送る文の件数（python-service の generate_embeddings と同じ）
OPENROUTER_BATCH_SIZE = 100

# OpenRouter のキーを読む環境変数
OPENROUTER_API_KEY_ENV = "OPENROUTER_API_KEY"


class OpenRouterEmbedder:
    """
    OpenRouter 経由のモデルで埋め込む

    キーは引数か環境変数 OPENROUTER_API_KEY から受け取り、どちらにも無ければ接続する前に例外にする。
    client を渡すと、その embeddings API を使う（テストで偽のクライアントを渡すため）。
    """

    def __init__(self, model: str, api_key: str | None = None, client=None):
        self._model = model
        if client is not None:
            self._client = client
            return
        key = api_key or os.environ.get(OPENROUTER_API_KEY_ENV)
        if not key:
            raise ValueError(
                f"OpenRouter のキーがありません。環境変数 {OPENROUTER_API_KEY_ENV} に設定してください"
            )
        # 実際に使うときだけ読み込む（ruri-v3 だけを使う比較では openai パッケージが要らない）
        from openai import OpenAI

        self._client = OpenAI(base_url=OPENROUTER_BASE_URL, api_key=key)

    def encode(self, texts: list[str], prefix: str) -> np.ndarray:
        """
        文を100件ずつ送って埋め込み、長さ1に正規化したベクトルを返す

        prefix は ruri-v3 専用の接頭辞なので、このモデルには付けない（LocalEmbedder と同じ呼び方にするため受け取る）。
        """
        vectors = []
        for start in range(0, len(texts), OPENROUTER_BATCH_SIZE):
            response = self._client.embeddings.create(
                input=texts[start : start + OPENROUTER_BATCH_SIZE],
                model=self._model,
                encoding_format="float",
            )
            vectors.extend(item.embedding for item in response.data)
        array = np.array(vectors)
        return array / np.linalg.norm(array, axis=1, keepdims=True)
