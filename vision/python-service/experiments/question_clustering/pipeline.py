"""
3つのクラスタリング方式をまとめて実行し、比べるための材料を作る

目的: 重要論点の生成方式を比べる実験（issue #277）で、同じ意見と埋め込みに3方式をかけ、
      方式ごとに「論点の候補」と「乱数の種による揺れ」をまとめる。
      あわせて、既存方式と共通の物差し（埋め込みの近さによる割り当て）の下限を決める。
方式: A = 広聴AI方式、B = 埋め込みに直接 Ward 法、C = HDBSCAN（clustering.py を参照）
注意: B は乱数を使わないため1回だけ実行する（seed は None）。
      C の最小クラスタの大きさは、平均的なクラスタの半分（ceil(n / (2 * n_clusters))）とし、
      論点にする書き手の下限（min_writers）より小さくはしない。
"""

import math
from dataclasses import dataclass, field

import numpy as np
from sklearn.metrics import adjusted_rand_score

from question_clustering.clustering import (
    cluster_hdbscan,
    cluster_kouchou,
    cluster_ward,
)
from question_clustering.metrics import assign_by_similarity
from question_clustering.opinions import Opinion, Question
from question_clustering.selection import Candidate, build_candidates

METHOD_IDS = ("A", "B", "C")

METHOD_NAMES = {
    "A": "広聴AI方式（UMAP→KMeans→Ward）",
    "B": "埋め込みに直接 Ward 法",
    "C": "HDBSCAN（UMAP 5次元）",
}


@dataclass
class MethodRun:
    """ある方式を1つの種で実行した結果"""

    seed: int | None
    labels: np.ndarray
    candidates: list[Candidate]


@dataclass
class MethodResult:
    """ある方式の、すべての種での実行結果と揺れ"""

    runs: list[MethodRun] = field(default_factory=list)

    @property
    def question_counts(self) -> list[int]:
        """種ごとの論点の候補の数"""
        return [len(run.candidates) for run in self.runs]

    @property
    def ari_mean(self) -> float | None:
        """最初の種の分け方と、ほかの種の分け方の一致度（ARI）の平均。1回だけなら None"""
        if len(self.runs) < 2:
            return None
        first = self.runs[0].labels
        return float(
            np.mean([adjusted_rand_score(first, r.labels) for r in self.runs[1:]])
        )


def run_methods(
    opinions: list[Opinion],
    embeddings: np.ndarray,
    n_clusters: int,
    min_writers: int,
    seeds: list[int],
) -> dict[str, MethodResult]:
    """3方式を実行し、方式 ID ごとの結果を返す"""
    min_cluster_size = max(min_writers, math.ceil(len(opinions) / (2 * n_clusters)))
    labelers = {
        "A": lambda seed: cluster_kouchou(embeddings, n_clusters=n_clusters, seed=seed),
        "B": lambda _seed: cluster_ward(embeddings, n_clusters=n_clusters),
        "C": lambda seed: cluster_hdbscan(
            embeddings, seed=seed, min_cluster_size=min_cluster_size
        ),
    }
    results = {}
    for method in METHOD_IDS:
        method_seeds: list[int | None] = [None] if method == "B" else list(seeds)
        result = MethodResult()
        for seed in method_seeds:
            labels = labelers[method](seed)
            result.runs.append(
                MethodRun(
                    seed=seed,
                    labels=labels,
                    candidates=build_candidates(
                        opinions, embeddings, labels, min_writers
                    ),
                )
            )
        results[method] = result
    return results


def common_min_similarity(
    baseline: list[Question],
    opinions: list[Opinion],
    opinion_embeddings: np.ndarray,
    question_embeddings: np.ndarray,
) -> float:
    """
    既存方式の根拠（関連度 0.8 以上の紐付け）の、意見と論点の類似度の中央値を返す。

    「既存方式で関連ありとされた組の、典型的な近さ」を、共通の物差しで割り当てる下限にする。
    根拠が1件も無いと決められないので ValueError にする。
    """
    index_of = {o.id: i for i, o in enumerate(opinions)}
    opinion_unit = opinion_embeddings / np.linalg.norm(
        opinion_embeddings, axis=1, keepdims=True
    )
    question_unit = question_embeddings / np.linalg.norm(
        question_embeddings, axis=1, keepdims=True
    )
    similarities = [
        float(opinion_unit[index_of[opinion_id]] @ question_unit[q_index])
        for q_index, question in enumerate(baseline)
        for opinion_id in question.support_ids
    ]
    if not similarities:
        raise ValueError(
            "既存方式の論点に根拠の紐付けが無いため、共通の物差しの下限を決められません"
        )
    return float(np.median(similarities))


def attach_solutions(
    questions: list[Question],
    opinions: list[Opinion],
    opinion_embeddings: np.ndarray,
    question_embeddings: np.ndarray,
    min_similarity: float,
) -> list[Question]:
    """
    課題だけから作った論点に、解決策をあとから割り当てる。

    各解決策を、埋め込みが最も近い論点の根拠に足す（下限 min_similarity 未満なら足さない）。
    課題はクラスタへの所属で根拠が決まっているので、ここでは扱わない。
    """
    solution_indices = [i for i, o in enumerate(opinions) if o.type == "solution"]
    assigned = assign_by_similarity(
        [opinions[i] for i in solution_indices],
        opinion_embeddings[solution_indices],
        [q.id for q in questions],
        question_embeddings,
        min_similarity,
    )
    return [
        Question(id=q.id, text=q.text, support_ids=q.support_ids + a.support_ids)
        for q, a in zip(questions, assigned, strict=True)
    ]
