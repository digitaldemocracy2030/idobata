"""
clustering モジュールのテスト

目的: 3つのクラスタリング方式（A: 広聴AI方式、B: 埋め込みに直接 Ward 法、C: HDBSCAN）が、
      はっきり分かれた架空の点の集まりを正しく分けること、種を固定すれば結果が変わらないことを確かめる。
前提: 埋め込みの代わりに、3つの塊からなる乱数の点を使う（実際の埋め込みモデルは使わない）。
"""

import numpy as np
from sklearn.metrics import adjusted_rand_score

from question_clustering.clustering import (
    cluster_hdbscan,
    cluster_kouchou,
    cluster_ward,
    recommended_cluster_count,
)


def build_blobs(per_blob: int = 20, dim: int = 16, seed: int = 0):
    """3つの離れた塊からなる点と、正解のラベルを返す"""
    rng = np.random.default_rng(seed)
    centers = np.eye(3, dim) * 10
    points = np.vstack(
        [center + rng.normal(scale=0.3, size=(per_blob, dim)) for center in centers]
    )
    truth = np.repeat(np.arange(3), per_blob)
    return points, truth


class TestRecommendedClusterCount:
    def test_cube_root_clamped_between_2_and_10(self):
        """件数の3乗根を2から10の範囲に収める"""
        assert recommended_cluster_count(1) == 2
        assert recommended_cluster_count(138) == 5
        assert recommended_cluster_count(100000) == 10


class TestClusterKouchou:
    def test_separates_clear_blobs(self):
        """はっきり分かれた塊を正しく分ける"""
        points, truth = build_blobs()

        labels = cluster_kouchou(points, n_clusters=3, seed=0)

        assert adjusted_rand_score(truth, labels) == 1.0

    def test_same_seed_gives_same_result(self):
        """同じ種なら同じ結果になる"""
        points, _ = build_blobs()

        first = cluster_kouchou(points, n_clusters=3, seed=7)
        second = cluster_kouchou(points, n_clusters=3, seed=7)

        assert (first == second).all()


class TestClusterWard:
    def test_separates_clear_blobs(self):
        """はっきり分かれた塊を正しく分ける"""
        points, truth = build_blobs()

        labels = cluster_ward(points, n_clusters=3)

        assert adjusted_rand_score(truth, labels) == 1.0


class TestClusterHdbscan:
    def test_finds_blobs_without_cluster_count(self):
        """個数を指定せずに塊を見つける"""
        points, truth = build_blobs()

        labels = cluster_hdbscan(points, seed=0, min_cluster_size=5)

        assigned = labels != -1
        assert len(set(labels[assigned])) == 3
        assert adjusted_rand_score(truth[assigned], labels[assigned]) == 1.0
