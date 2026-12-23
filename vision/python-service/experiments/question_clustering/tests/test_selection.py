"""
selection モジュールのテスト

目的: クラスタから論点の候補を作るときに、書き手が k 人未満のクラスタを外すこと、
      代表的な意見を重心に近い順・書き手を重ねずに選ぶことを確かめる。
前提: 意見と埋め込みは架空のものを使う。
"""

import numpy as np

from question_clustering.opinions import Opinion
from question_clustering.selection import build_candidates


def opinion(opinion_id: str, writer: str, kind: str = "problem") -> Opinion:
    return Opinion(id=opinion_id, type=kind, text=f"{opinion_id} の意見", writer=writer)


class TestBuildCandidates:
    def test_drops_clusters_with_fewer_writers_than_k(self):
        """書き手がk人未満のクラスタは論点の候補にしない"""
        opinions = [
            opinion("p-1", "user-a"),
            opinion("p-2", "user-b"),
            opinion("p-3", "user-c"),
            # クラスタ1は同じ人の意見2件だけ
            opinion("p-4", "user-d"),
            opinion("p-5", "user-d"),
        ]
        embeddings = np.eye(5)
        labels = np.array([0, 0, 0, 1, 1])

        candidates = build_candidates(opinions, embeddings, labels, min_writers=3)

        assert [c.member_ids for c in candidates] == [["p-1", "p-2", "p-3"]]
        assert candidates[0].writer_count == 3

    def test_ignores_noise_label(self):
        """どこにも入らない意見のラベルはクラスタとして扱わない"""
        opinions = [opinion(f"p-{i}", f"user-{i}") for i in range(4)]
        embeddings = np.eye(4)
        labels = np.array([-1, -1, -1, -1])

        assert build_candidates(opinions, embeddings, labels, min_writers=1) == []

    def test_representatives_closest_first_with_unique_writers(self):
        """代表的な意見は重心に近い順で書き手を重ねない"""
        opinions = [
            opinion("p-1", "user-a"),
            opinion("p-2", "user-a"),  # p-1 と同じ書き手なので代表から外れる
            opinion("p-3", "user-b"),
            opinion("p-4", "user-c"),
        ]
        # 重心は (0.85, 0.15, 0.2) の向き。重心との類似度: p-1 = p-2（0.85）> p-3（0.77）> p-4（0.67）
        embeddings = np.array(
            [[1.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.8, 0.6, 0.0], [0.6, 0.0, 0.8]]
        )
        labels = np.array([0, 0, 0, 0])

        candidates = build_candidates(
            opinions, embeddings, labels, min_writers=1, max_representatives=3
        )

        assert candidates[0].representative_ids == ["p-1", "p-3", "p-4"]

    def test_candidates_sorted_by_writer_count(self):
        """候補は書き手の多い順に並ぶ"""
        opinions = [
            opinion("p-1", "user-a"),
            opinion("p-2", "user-b"),
            opinion("p-3", "user-c"),
            opinion("p-4", "user-d"),
            opinion("p-5", "user-e"),
        ]
        embeddings = np.eye(5)
        labels = np.array([0, 1, 1, 1, 0])

        candidates = build_candidates(opinions, embeddings, labels, min_writers=1)

        assert [c.writer_count for c in candidates] == [3, 2]
