"""
論点の集まりを比べる指標

目的: 重要論点の生成方式を比べる実験（issue #277）で、既存方式とクラスタ方式を同じ指標で並べる。
指標: - question_count: 論点の数
      - support_opinions / support_writers: 各論点を支える意見の件数・書き手の人数（最小・中央値・最大）
      - uncovered_opinion_ratio: どの論点にも支えとして入らなかった意見の割合
      - uncovered_writer_ratio: 意見が1件もどの論点にも入らなかった書き手の割合
      - small_question_count: 書き手が min_writers 人未満の論点の数
      - support_jaccard_mean / support_jaccard_max: 論点の組ごとの、支える意見の重なり（Jaccard 係数）
      - question_similarity_max: 論点文の埋め込みどうしのコサイン類似度の最大値（埋め込みを渡した場合だけ）
共通の物差し: 既存方式（LLM の紐付け）とクラスタ方式（所属）では根拠の数え方が違うため、
      assign_by_similarity で「各意見を埋め込みが最も近い論点に割り当てる」根拠も作れるようにする。
"""

from dataclasses import dataclass
from itertools import combinations
from statistics import median

import numpy as np

from question_clustering.opinions import Opinion


@dataclass
class QuestionSupport:
    """論点の ID と、それを支える意見の ID"""

    id: str
    support_ids: list[str]


def _spread(values: list[int]) -> dict:
    """最小・中央値・最大をまとめる（論点が無いときは None）"""
    if not values:
        return {"min": None, "median": None, "max": None}
    return {"min": min(values), "median": float(median(values)), "max": max(values)}


def _normalize(vectors: np.ndarray) -> np.ndarray:
    return vectors / np.linalg.norm(vectors, axis=1, keepdims=True)


def summarize(
    opinions: list[Opinion],
    questions: list[QuestionSupport],
    min_writers: int,
    question_embeddings: np.ndarray | None = None,
) -> dict:
    """論点の集まりを、モジュール冒頭に挙げた指標にまとめる"""
    writer_of = {o.id: o.writer for o in opinions}
    supports = [set(q.support_ids) for q in questions]
    writer_counts = [len({writer_of[i] for i in s}) for s in supports]

    covered = set().union(*supports) if supports else set()
    covered_writers = {writer_of[i] for i in covered}
    all_writers = {o.writer for o in opinions}

    jaccards = [
        len(a & b) / len(a | b) if a | b else 0.0 for a, b in combinations(supports, 2)
    ]

    summary = {
        "question_count": len(questions),
        "support_opinions": _spread([len(s) for s in supports]),
        "support_writers": _spread(writer_counts),
        "uncovered_opinion_ratio": 1 - len(covered) / len(opinions),
        "uncovered_writer_ratio": 1 - len(covered_writers) / len(all_writers),
        "small_question_count": sum(1 for c in writer_counts if c < min_writers),
        "support_jaccard_mean": float(np.mean(jaccards)) if jaccards else 0.0,
        "support_jaccard_max": max(jaccards, default=0.0),
    }
    if question_embeddings is not None and len(questions) > 1:
        normalized = _normalize(question_embeddings)
        similarities = normalized @ normalized.T
        upper = similarities[np.triu_indices(len(questions), k=1)]
        summary["question_similarity_max"] = float(upper.max())
    return summary


def assign_by_similarity(
    opinions: list[Opinion],
    opinion_embeddings: np.ndarray,
    question_ids: list[str],
    question_embeddings: np.ndarray,
    min_similarity: float,
) -> list[QuestionSupport]:
    """
    各意見を、埋め込みのコサイン類似度が最も高い論点に割り当てる（共通の物差し）。

    最も高い類似度でも min_similarity 未満の意見は、どの論点にも割り当てない。
    論点が1つも無い場合は、空のリストを返す（埋め込みの配列の形を問わない）。
    """
    if not question_ids:
        return []
    similarities = _normalize(opinion_embeddings) @ _normalize(question_embeddings).T
    best = similarities.argmax(axis=1)
    supports = {qid: [] for qid in question_ids}
    for i, opinion in enumerate(opinions):
        if similarities[i, best[i]] >= min_similarity:
            supports[question_ids[best[i]]].append(opinion.id)
    return [QuestionSupport(id=qid, support_ids=ids) for qid, ids in supports.items()]
