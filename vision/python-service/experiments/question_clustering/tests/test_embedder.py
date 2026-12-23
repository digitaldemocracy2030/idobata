"""
embedder モジュールの OpenRouterEmbedder のテスト

目的: 本番と同じ埋め込みモデル（OpenRouter 経由）で比べられるよう、OpenRouterEmbedder が
      文をまとめて送り、長さ1に正規化したベクトルを返すことを確かめる。
      キーが無いときは、外部に接続する前に例外にすることも確かめる。
前提: OpenRouter には接続せず、埋め込みの API を模した偽のクライアントを渡す。
"""

from types import SimpleNamespace

import numpy as np
import pytest

from question_clustering.embedder import OpenRouterEmbedder


class FakeEmbeddingsApi:
    """受け取った文とモデルを記録し、文ごとに決まったベクトルを返す偽の embeddings API"""

    def __init__(self):
        self.calls = []

    def create(self, input, model, encoding_format):
        self.calls.append({"input": list(input), "model": model})
        return SimpleNamespace(
            data=[SimpleNamespace(embedding=[3.0, 4.0]) for _ in input]
        )


def build_client():
    api = FakeEmbeddingsApi()
    return SimpleNamespace(embeddings=api), api


class TestOpenRouterEmbedder:
    def test_sends_texts_without_prefix_and_returns_unit_vectors(self):
        """文は接頭辞を付けずに送り（接頭辞は ruri-v3 専用）、長さ1のベクトルを返す"""
        client, api = build_client()
        embedder = OpenRouterEmbedder("openai/text-embedding-3-small", client=client)

        vectors = embedder.encode(
            ["バスの本数が少ない。", "運賃が高い。"], "トピック: "
        )

        assert api.calls == [
            {
                "input": ["バスの本数が少ない。", "運賃が高い。"],
                "model": "openai/text-embedding-3-small",
            }
        ]
        np.testing.assert_allclose(vectors, [[0.6, 0.8], [0.6, 0.8]])

    def test_sends_texts_in_batches_of_100(self):
        """文は100件ずつに分けて送る"""
        client, api = build_client()
        embedder = OpenRouterEmbedder("openai/text-embedding-3-small", client=client)

        vectors = embedder.encode([f"意見{i}" for i in range(150)], "")

        assert [len(call["input"]) for call in api.calls] == [100, 50]
        assert vectors.shape == (150, 2)

    def test_raises_without_api_key(self, monkeypatch):
        """キーが環境変数にも引数にも無ければ、接続する前に例外にする"""
        monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

        with pytest.raises(ValueError):
            OpenRouterEmbedder("openai/text-embedding-3-small")
