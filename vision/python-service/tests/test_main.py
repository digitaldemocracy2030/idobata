"""
python-service メインモジュールのテスト

目的: クライアント初期化・モデルパラメータ受け渡しの正常動作を検証する。
注意: ChromaDB・外部API呼び出しはモックを使用する。
"""

import os
import pytest
from unittest.mock import MagicMock, patch


class TestClientInitialization:
    """OpenAIクライアント初期化のテスト（Issue #552: 接続先は backend からヘッダーで受け取る）。"""

    def _load_main(self):
        import sys
        if "app.main" in sys.modules:
            del sys.modules["app.main"]

    def test_受け取った接続先のURLとAPIキーでクライアントが初期化される(self):
        """backend が渡した接続先（OpenAI の API など）の URL と API キーで、OpenAI クライアントを作ること。"""
        import sys
        self._load_main()
        try:
            with patch("chromadb.PersistentClient"), \
                 patch("openai.OpenAI") as mock_openai:
                import app.main  # noqa: F401
                mock_openai.reset_mock()
                app.main.get_openai_client("https://api.openai.com/v1", "sk-openai-key")
                mock_openai.assert_called_once_with(
                    base_url="https://api.openai.com/v1",
                    api_key="sk-openai-key",
                )
        finally:
            if "app.main" in sys.modules:
                del sys.modules["app.main"]

    def test_APIキーが無ければ_理由を添えて断る(self):
        """埋め込みの API キーが登録されていないときは、管理画面での登録を促す理由で断ること。"""
        import sys
        from fastapi import HTTPException
        self._load_main()
        try:
            with patch("chromadb.PersistentClient"), patch("openai.OpenAI"):
                import app.main
                with pytest.raises(HTTPException) as raised:
                    app.main.get_openai_client("https://openrouter.ai/api/v1", None)
                assert raised.value.status_code == 500
                assert "API キー" in raised.value.detail
        finally:
            if "app.main" in sys.modules:
                del sys.modules["app.main"]

    @pytest.mark.parametrize("base_url", [None, "", "ftp://llm.example.com/v1", "file:///etc/passwd"])
    def test_接続先のURLが無いかhttp以外なら断る(self, base_url):
        """接続先の URL が渡されていない、または http・https 以外のときは、外へ送らずに断ること。"""
        import sys
        from fastapi import HTTPException
        self._load_main()
        try:
            with patch("chromadb.PersistentClient"), patch("openai.OpenAI") as mock_openai:
                import app.main
                mock_openai.reset_mock()
                with pytest.raises(HTTPException):
                    app.main.get_openai_client(base_url, "sk-openai-key")
                mock_openai.assert_not_called()
        finally:
            if "app.main" in sys.modules:
                del sys.modules["app.main"]


class TestEmbeddingDestinationHeaders:
    """backend がヘッダーで渡した接続先で、埋め込みを作ること（Issue #552）。"""

    def test_一時的な埋め込みは_ヘッダーの接続先で作る(self, monkeypatch):
        """X-Embedding-Base-URL・X-Embedding-API-Key の接続先とキーで、OpenAI クライアントを作って埋め込むこと。"""
        import sys
        from fastapi.testclient import TestClient
        if "app.main" in sys.modules:
            del sys.modules["app.main"]
        monkeypatch.setenv("PYTHON_SERVICE_API_KEY", "shared-key-for-test")

        mock_client = MagicMock()
        mock_embedding = MagicMock()
        mock_embedding.embedding = [0.1, 0.2, 0.3]
        mock_client.embeddings.create.return_value = MagicMock(data=[mock_embedding])

        try:
            with patch("chromadb.PersistentClient"), \
                 patch("openai.OpenAI", return_value=mock_client) as mock_openai:
                import app.main as m
                http = TestClient(m.app)
                response = http.post(
                    "/api/embeddings/transient",
                    json={"text": "駅前の広場", "model": "text-embedding-3-small"},
                    headers={
                        "x-service-key": "shared-key-for-test",
                        "X-Embedding-Base-URL": "https://api.openai.com/v1",
                        "X-Embedding-API-Key": "sk-openai-key",
                    },
                )
                assert response.status_code == 200
                assert response.json() == {"embedding": [0.1, 0.2, 0.3]}
                mock_openai.assert_called_with(
                    base_url="https://api.openai.com/v1",
                    api_key="sk-openai-key",
                )
                assert mock_client.embeddings.create.call_args.kwargs["model"] == "text-embedding-3-small"
        finally:
            if "app.main" in sys.modules:
                del sys.modules["app.main"]


@pytest.fixture
def loaded_main():
    """app.mainモジュールをモック環境でインポートして提供するフィクスチャ。"""
    import sys
    if "app.main" in sys.modules:
        del sys.modules["app.main"]
    with patch("chromadb.PersistentClient"), \
         patch("openai.OpenAI"):
        import app.main as m
        yield m
    if "app.main" in sys.modules:
        del sys.modules["app.main"]


class TestEmbeddingRequestModel:
    """EmbeddingRequestモデルのフィールドテスト。"""

    def test_EmbeddingRequest_にmodelフィールドが存在する(self, loaded_main):
        """EmbeddingRequestにmodelフィールドが存在し、デフォルト値がopenai/text-embedding-3-smallであること。"""
        request = loaded_main.EmbeddingRequest(items=[], collectionName="テスト用コレクション")
        assert request.model == "openai/text-embedding-3-small"

    def test_EmbeddingRequest_にカスタムmodelを指定できる(self, loaded_main):
        """EmbeddingRequestにカスタムモデルIDを指定できること。"""
        request = loaded_main.EmbeddingRequest(items=[], collectionName="テスト用コレクション", model="google/gemini-embedding-001")
        assert request.model == "google/gemini-embedding-001"

    def test_TransientEmbeddingRequest_にmodelフィールドが存在する(self, loaded_main):
        """TransientEmbeddingRequestにmodelフィールドが存在し、デフォルト値がopenai/text-embedding-3-smallであること。"""
        request = loaded_main.TransientEmbeddingRequest(text="テスト")
        assert request.model == "openai/text-embedding-3-small"


class TestGenerateEmbeddingsModel:
    """generate_embeddings関数のモデルパラメータテスト。"""

    @pytest.mark.asyncio
    async def test_generate_embeddings_がmodelパラメータをAPIに渡す(self):
        """generate_embeddings関数がmodelパラメータをOpenAI API呼び出しに使用すること。"""
        import sys
        if "app.main" in sys.modules:
            del sys.modules["app.main"]

        mock_client = MagicMock()
        mock_embedding = MagicMock()
        mock_embedding.embedding = [0.1, 0.2, 0.3]
        mock_response = MagicMock()
        mock_response.data = [mock_embedding]
        mock_client.embeddings.create.return_value = mock_response

        with patch("chromadb.PersistentClient"), \
             patch("openai.OpenAI", return_value=mock_client):
            import app.main as m

            result = await m.generate_embeddings(["テスト文字列"], model="google/gemini-embedding-001", base_url="https://openrouter.ai/api/v1", api_key="test-key")

            mock_client.embeddings.create.assert_called_once()
            call_args = mock_client.embeddings.create.call_args
            actual_model = call_args.kwargs.get("model")
            if actual_model is None and call_args.args:
                actual_model = call_args.args[0]
            assert actual_model == "google/gemini-embedding-001"
            assert result == [[0.1, 0.2, 0.3]]

    @pytest.mark.asyncio
    async def test_generate_embeddings_のデフォルトmodelはopenai_text_embedding_3_small(self):
        """generate_embeddings関数のデフォルトモデルがopenai/text-embedding-3-smallであること。"""
        import sys
        if "app.main" in sys.modules:
            del sys.modules["app.main"]

        mock_client = MagicMock()
        mock_embedding = MagicMock()
        mock_embedding.embedding = [0.1, 0.2, 0.3]
        mock_response = MagicMock()
        mock_response.data = [mock_embedding]
        mock_client.embeddings.create.return_value = mock_response

        with patch("chromadb.PersistentClient"), \
             patch("openai.OpenAI", return_value=mock_client):
            import app.main as m

            await m.generate_embeddings(["テスト文字列"], base_url="https://openrouter.ai/api/v1", api_key="test-key")

            call_kwargs = mock_client.embeddings.create.call_args.kwargs
            assert call_kwargs["model"] == "openai/text-embedding-3-small"


class TestSearchVectorsSimilarity:
    """ベクトル検索が返す類似度のテスト（Issue #579）。"""

    @pytest.mark.asyncio
    async def test_近い意見ほど類似度が大きい(self, loaded_main):
        """ChromaDB のコサイン距離を、コサイン類似度（1 - 距離）に直して、近い順のまま返すこと。"""
        collection = MagicMock()
        collection.query.return_value = {
            "ids": [["近い意見", "関係のない意見", "逆向きの意見"]],
            "distances": [[0.1, 1.0, 1.5]],
            "metadatas": [[{}, {}, {}]],
            "embeddings": None,
        }
        request = loaded_main.SearchRequest(
            queryVector=[0.1, 0.2],
            filter={"topicId": "テーマ1", "itemType": "problem"},
            k=3,
            collectionName="test_collection",
        )

        with patch.object(loaded_main, "get_existing_collection", return_value=collection):
            response = await loaded_main.search_vectors(request)

        assert [r.id for r in response.results] == ["近い意見", "関係のない意見", "逆向きの意見"]
        assert [r.similarity for r in response.results] == pytest.approx([0.9, 0.0, -0.5])
