"""
重要論点を作るために、課題の埋め込みをクラスタに分ける（issue #277）

方式: 広聴AI（digitaldemocracy2030/kouchou-ai）の階層クラスタリングの手順を参考に、独自に実装した
      （コードは流用していない）。
      埋め込みを長さ1に正規化 → UMAP（2次元）→ KMeans で細かく分ける → 細かいクラスタの重心を
      Ward 法で目的の個数に統合する。
個数: 件数 n から max(2, min(10, round(n^(1/3))))（広聴AIの推奨式と同じ）。
座標: クラスタ分けに使った UMAP の2次元の座標を、散布図のために意見ごとに返す（issue #301）。
      図のまとまりと論点のまとまりが一致するよう、表示用に別の次元削減はしない。
割り当て: 解決策など、クラスタ分けに加えない文は、元の埋め込みの空間で重心（長さ1）とのコサイン
      類似度が最も高いクラスタに割り当てる（issue #277。クラスタごとの立場の判定に使う）。
注意: - 乱数の種を受け取り、UMAP と KMeans の両方に渡す。種が同じなら結果は変わらない。
      - 比較の実験（experiments/question_clustering）も、この関数を使う。
      - UMAP は、複数のスレッドで同時に動かすと、例外になるか、エラーなしで違う結果を返す。
        そのため、同じプロセスの中では1つずつ動かす（_umap_lock）。
"""

import threading
from typing import NamedTuple

import numpy as np
from scipy.cluster.hierarchy import fcluster, linkage
from sklearn.cluster import KMeans
from umap import UMAP

# クラスタリングを行う最小の件数（広聴AIと同じく、これより少なければ分けない）
MIN_ITEMS_FOR_CLUSTERING = 4

# 推奨クラスタ数の下限・上限（広聴AIの推奨式と同じ）
MIN_RECOMMENDED_CLUSTERS = 2
MAX_RECOMMENDED_CLUSTERS = 10

# KMeans にかける細かいクラスタの数の上限。広聴AIの2段目（1段目の2乗）にならう
MAX_FINE_CLUSTERS = 1000

# UMAP の近傍数の既定値（umap-learn の既定と同じ）
DEFAULT_UMAP_NEIGHBORS = 15

# UMAP を1つずつ動かすための鍵。API はリクエストごとに別のスレッドで分けるので、
# 2つのテーマの論点を同時に作ると、UMAP が同時に動く
_umap_lock = threading.Lock()


def recommended_cluster_count(n: int) -> int:
    """意見の件数 n から、推奨するクラスタの個数 max(2, min(10, round(n^(1/3)))) を返す"""
    return max(
        MIN_RECOMMENDED_CLUSTERS,
        min(MAX_RECOMMENDED_CLUSTERS, round(n ** (1 / 3))),
    )


def normalize(embeddings: np.ndarray) -> np.ndarray:
    """各ベクトルを長さ1にする（ユークリッド距離がコサイン距離と同じ順序になる）"""
    return embeddings / np.linalg.norm(embeddings, axis=1, keepdims=True)


def reduce_with_umap(embeddings: np.ndarray, dimensions: int, seed: int) -> np.ndarray:
    """件数が少ないときは近傍数を件数未満に下げて、UMAP で次元を落とす"""
    n = len(embeddings)
    neighbors = DEFAULT_UMAP_NEIGHBORS if n > DEFAULT_UMAP_NEIGHBORS else max(2, n - 1)
    reducer = UMAP(
        n_components=dimensions,
        n_neighbors=neighbors,
        metric="cosine",
        random_state=seed,
        # random_state を指定したときに並列化されず、結果が再現できるようにする
        n_jobs=1,
        # 広聴AIと同じ従来（umap-learn 0.5 系）の手順に固定する。将来の既定の変更で結果が変わらないようにする
        compatibility_layout=True,
    )
    with _umap_lock:
        return reducer.fit_transform(embeddings)


class QuestionClustering(NamedTuple):
    """重要論点のためのクラスタリングの結果"""

    # クラスタごとの、意見の位置（入力の順番）。重心に近い順
    groups: list[list[int]]
    # 意見ごとの2次元の座標 (x, y)。入力と同じ順。クラスタ分けに使った UMAP の座標
    coordinates: list[tuple[float, float]]


def cluster_kouchou(embeddings: np.ndarray, n_clusters: int, seed: int) -> np.ndarray:
    """
    UMAP（2次元）→ KMeans で細かく分け、その重心を Ward 法で n_clusters 個に統合する。

    細かいクラスタの数は n_clusters の2乗（件数と上限を超えない）とする。
    戻り値は、入力と同じ順のクラスタ番号（0 から n_clusters - 1）。
    """
    labels, _ = cluster_kouchou_with_coordinates(embeddings, n_clusters, seed)
    return labels


def cluster_kouchou_with_coordinates(
    embeddings: np.ndarray, n_clusters: int, seed: int
) -> tuple[np.ndarray, np.ndarray]:
    """cluster_kouchou と同じ手順で分け、クラスタ番号と、分けるのに使った2次元の座標を返す"""
    coords = reduce_with_umap(normalize(embeddings), dimensions=2, seed=seed)
    fine = max(
        n_clusters,
        min(MAX_FINE_CLUSTERS, len(embeddings), n_clusters * n_clusters),
    )
    kmeans = KMeans(n_clusters=fine, random_state=seed, n_init="auto").fit(coords)
    if fine == n_clusters:
        return kmeans.labels_, coords
    # 細かいクラスタの重心が、統合後のどのクラスタに入るか（fcluster は1から数える）
    center_to_cluster = fcluster(
        linkage(kmeans.cluster_centers_, method="ward"),
        t=n_clusters,
        criterion="maxclust",
    )
    return center_to_cluster[kmeans.labels_] - 1, coords


def cluster_for_questions(
    embeddings: np.ndarray, n_clusters: int, seed: int
) -> QuestionClustering:
    """
    埋め込みをクラスタに分け、クラスタごとに、意見の位置（入力の順番）を重心に近い順に並べて返す。
    あわせて、意見ごとの2次元の座標（クラスタ分けに使ったもの）を入力と同じ順で返す。

    重心への近さはコサイン類似度で測る。類似度が同じときは入力の順を保つ。
    空のクラスタは返さない。
    """
    labels, coords = cluster_kouchou_with_coordinates(
        embeddings, n_clusters=n_clusters, seed=seed
    )
    unit = normalize(embeddings)
    groups = []
    for label in sorted(set(labels.tolist())):
        indices = np.flatnonzero(labels == label)
        centroid = unit[indices].mean(axis=0)
        order = np.argsort(-(unit[indices] @ centroid), kind="stable")
        groups.append(indices[order].tolist())
    return QuestionClustering(
        groups=groups,
        coordinates=[(float(x), float(y)) for x, y in coords],
    )


def assign_to_nearest_cluster(
    embeddings: np.ndarray, groups: list[list[int]], assign_embeddings: np.ndarray
) -> list[list[int]]:
    """
    クラスタ分けに加えない文（解決策など）を、重心が最も近いクラスタに割り当てる（issue #277）。

    embeddings と groups は cluster_for_questions に渡した埋め込みと、その結果のクラスタ。
    重心は、各クラスタの意見を長さ1にして平均し、さらに長さ1にしたもの。重心も長さ1にするのは、
    意見が広がったクラスタほど平均が短くなり、内積で比べると不利になるため。
    比べるのは元の埋め込みの空間で、UMAP の2次元ではない（クラスタ分けにも座標にも影響させない）。
    戻り値は groups と同じ順の、クラスタごとの割り当てた文の位置（assign_embeddings の順番）。
    各クラスタの中は重心に近い順で、類似度が同じときは入力の順を保つ。
    最も近いクラスタが複数あるときは、groups の先にあるクラスタに入れる。
    """
    if len(assign_embeddings) == 0:
        return [[] for _ in groups]
    unit = normalize(embeddings)
    centroids = normalize(np.vstack([unit[group].mean(axis=0) for group in groups]))
    # 文ごと・クラスタごとのコサイン類似度（行: 文、列: クラスタ）
    similarities = normalize(assign_embeddings) @ centroids.T
    nearest = similarities.argmax(axis=1)
    assigned = []
    for label in range(len(groups)):
        indices = np.flatnonzero(nearest == label)
        order = np.argsort(-similarities[indices, label], kind="stable")
        assigned.append(indices[order].tolist())
    return assigned
