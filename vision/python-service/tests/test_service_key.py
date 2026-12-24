"""
python-service の共有の鍵（PYTHON_SERVICE_API_KEY）のテスト（本家 PR #532 の積み直し）

目的: python-service を呼べるのは、鍵を知っている idea-backend だけであることを確かめる。
内容:
  - /api/* は、x-service-key ヘッダーの値が PYTHON_SERVICE_API_KEY と同じときだけ通す
  - 鍵が設定されていなければ、/api/* はすべて 503 で断る
  - /api/ の外（ヘルスチェックの /）は鍵なしで通す
  - ブラウザから呼ぶサービスではないので、CORS を許可しない
注意: ChromaDB と OpenAI のクライアントは差し替える。鍵を通ったかは、
      リクエストの本文の検証で 422 になること（鍵の検査の後に起きる）で見分ける。
"""

import sys
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

SERVICE_KEY = "backend-and-python-share-this-key"
# /api/* の代表。本文が空なら、鍵を通った後の本文の検証で 422 になる
API_PATH = "/api/embeddings/transient"
HTTP_UNPROCESSABLE = 422


@pytest.fixture
def make_client(monkeypatch):
    """PYTHON_SERVICE_API_KEY を指定して app.main を読み込み直し、テスト用クライアントを返す"""

    def _make(service_key: str | None) -> TestClient:
        if service_key is None:
            monkeypatch.delenv("PYTHON_SERVICE_API_KEY", raising=False)
        else:
            monkeypatch.setenv("PYTHON_SERVICE_API_KEY", service_key)
        if "app.main" in sys.modules:
            del sys.modules["app.main"]
        with patch("chromadb.PersistentClient"), patch("openai.OpenAI"):
            from app import main

            return TestClient(main.app)

    yield _make
    if "app.main" in sys.modules:
        del sys.modules["app.main"]


def test_正しい鍵を付けた場合_鍵の検査を通る(make_client):
    client = make_client(SERVICE_KEY)
    response = client.post(API_PATH, json={}, headers={"x-service-key": SERVICE_KEY})
    assert response.status_code == HTTP_UNPROCESSABLE


def test_鍵を付けない場合_401で断る(make_client):
    client = make_client(SERVICE_KEY)
    response = client.post(API_PATH, json={})
    assert response.status_code == 401


def test_違う鍵を付けた場合_401で断る(make_client):
    client = make_client(SERVICE_KEY)
    response = client.post(API_PATH, json={}, headers={"x-service-key": "guessed-key"})
    assert response.status_code == 401


def test_鍵が設定されていない場合_api_はすべて503で断る(make_client):
    client = make_client(None)
    response = client.post(API_PATH, json={}, headers={"x-service-key": ""})
    assert response.status_code == 503


def test_api_の外のヘルスチェックは鍵なしで通る(make_client):
    client = make_client(SERVICE_KEY)
    response = client.get("/")
    assert response.status_code == 200


def test_ブラウザからの呼び出しに_CORS_の許可を返さない(make_client):
    client = make_client(SERVICE_KEY)
    response = client.get("/", headers={"Origin": "https://attacker.example"})
    assert "access-control-allow-origin" not in response.headers
