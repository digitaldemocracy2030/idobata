"""
クラスタから論点の候補を作る

目的: 重要論点の生成方式を比べる実験（issue #277）で、クラスタを「論点の候補」にする条件と、
      論点文を作る LLM に渡す代表的な意見の選び方を定める。
仕様: - 書き手が min_writers 人未満のクラスタは候補にしない（最小寄与人数 k（#146）と同じ物差し）
      - ラベル -1（HDBSCAN でどこにも入らなかった意見）はクラスタとして扱わない
      - 代表的な意見は、クラスタの重心にコサイン類似度で近い順に選び、同じ書き手の意見は1件だけにする
      - 候補は書き手の多い順に並べる（同数なら意見の多い順）
"""

from dataclasses import dataclass

import numpy as np

from question_clustering.opinions import Opinion

NOISE_LABEL = -1

# LLM に渡す代表的な意見の既定の件数
DEFAULT_MAX_REPRESENTATIVES = 8


@dataclass
class Candidate:
    """論点の候補になるクラスタ"""

    label: int
    member_ids: list[str]
    writer_count: int
    representative_ids: list[str]


def build_candidates(
    opinions: list[Opinion],
    embeddings: np.ndarray,
    labels: np.ndarray,
    min_writers: int,
    max_representatives: int = DEFAULT_MAX_REPRESENTATIVES,
) -> list[Candidate]:
    """クラスタ番号から、書き手の条件を満たす論点の候補を作る"""
    normalized = embeddings / np.linalg.norm(embeddings, axis=1, keepdims=True)
    candidates = []
    for label in sorted(set(labels.tolist()) - {NOISE_LABEL}):
        indices = np.flatnonzero(labels == label)
        writers = {opinions[i].writer for i in indices}
        if len(writers) < min_writers:
            continue

        # 重心に近い順に並べ、書き手が重ならないように代表を選ぶ。
        # 類似度が同じときは元の並び順を保つ（stable ソート）
        centroid = normalized[indices].mean(axis=0)
        similarities = normalized[indices] @ centroid
        ordered = indices[np.argsort(-similarities, kind="stable")]
        representatives: list[str] = []
        seen_writers: set[str] = set()
        for i in ordered:
            if opinions[i].writer in seen_writers:
                continue
            seen_writers.add(opinions[i].writer)
            representatives.append(opinions[i].id)
            if len(representatives) == max_representatives:
                break

        candidates.append(
            Candidate(
                label=label,
                member_ids=[opinions[i].id for i in indices],
                writer_count=len(writers),
                representative_ids=representatives,
            )
        )
    candidates.sort(key=lambda c: (-c.writer_count, -len(c.member_ids)))
    return candidates
