"""
意見の埋め込みをクラスタに分ける3つの方式

目的: 重要論点の生成方式を比べる実験（issue #277）で、次の3方式を同じ入力で試せるようにする。
  - A. 広聴AI方式（cluster_kouchou）: UMAP（2次元）→ KMeans → 重心を Ward 法で統合
       本番の python-service（app/question_clustering.py）と同じ関数を使う
  - B. 埋め込みに直接 Ward 法（cluster_ward）: 乱数を使わないので、実行ごとに結果が変わらない
  - C. HDBSCAN（cluster_hdbscan）: UMAP（5次元）→ HDBSCAN。個数を自動で決め、どこにも入らない意見を -1 にする
戻り値: どの方式も、意見の並びと同じ順のクラスタ番号（numpy 配列）を返す。
注意: - 埋め込みはコサイン類似度で比べる前提なので、各方式の入口で長さ1に正規化する。
      - app パッケージを import するため、python-service ディレクトリを PYTHONPATH に含めて実行する。
"""

import numpy as np
from sklearn.cluster import HDBSCAN, AgglomerativeClustering

from app.question_clustering import (
    cluster_kouchou,
    normalize,
    recommended_cluster_count,
    reduce_with_umap,
)

__all__ = [
    "cluster_hdbscan",
    "cluster_kouchou",
    "cluster_ward",
    "recommended_cluster_count",
]

# 方式 C で UMAP が落とす次元の数（HDBSCAN は2次元より少し高い次元のほうが密度を捉えやすい）
HDBSCAN_UMAP_DIMENSIONS = 5


def cluster_ward(embeddings: np.ndarray, n_clusters: int) -> np.ndarray:
    """方式 B: 正規化した埋め込みに、そのまま Ward 法の凝集型クラスタリングをかける"""
    return AgglomerativeClustering(n_clusters=n_clusters, linkage="ward").fit_predict(
        normalize(embeddings)
    )


def cluster_hdbscan(
    embeddings: np.ndarray, seed: int, min_cluster_size: int
) -> np.ndarray:
    """
    方式 C: UMAP（5次元）→ HDBSCAN。どのクラスタにも入らない意見は -1 になる。

    min_cluster_size は、論点にする最小の意見の件数の目安として呼び出し側が決める。
    """
    coords = reduce_with_umap(
        normalize(embeddings), dimensions=HDBSCAN_UMAP_DIMENSIONS, seed=seed
    )
    return HDBSCAN(min_cluster_size=min_cluster_size).fit_predict(coords)
