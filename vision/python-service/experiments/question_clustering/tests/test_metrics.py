"""
metrics モジュールのテスト

目的: 既存方式とクラスタ方式を同じ指標（論点の数・支える意見と書き手・拾われなかった意見・重複・
      少人数の論点）で並べるための計算が正しいことを確かめる。
前提: 意見・論点・埋め込みは架空のものを使う。
"""

import numpy as np
import pytest

from question_clustering.metrics import (
    QuestionSupport,
    assign_by_similarity,
    summarize,
)
from question_clustering.opinions import Opinion


def build_opinions() -> list[Opinion]:
    """書き手3人・意見4件の架空のテーマ"""
    return [
        Opinion(id="p-1", type="problem", text="本数が少ない", writer="user-a"),
        Opinion(id="p-2", type="problem", text="夜の便がない", writer="user-a"),
        Opinion(id="s-1", type="solution", text="乗合タクシー", writer="user-b"),
        Opinion(id="p-3", type="problem", text="運賃が高い", writer="user-c"),
    ]


class TestSummarize:
    def test_counts_questions_support_opinions_and_writers(self):
        """論点の数と支える意見の件数と書き手の人数を数える"""
        questions = [
            QuestionSupport(id="q-1", support_ids=["p-1", "p-2", "s-1"]),
            QuestionSupport(id="q-2", support_ids=["p-1"]),
        ]

        summary = summarize(build_opinions(), questions, min_writers=2)

        assert summary["question_count"] == 2
        assert summary["support_opinions"] == {"min": 1, "median": 2.0, "max": 3}
        assert summary["support_writers"] == {"min": 1, "median": 1.5, "max": 2}

    def test_reports_uncovered_opinion_and_writer_ratios(self):
        """拾われなかった意見と書き手の割合を出す"""
        questions = [QuestionSupport(id="q-1", support_ids=["p-1", "s-1"])]

        summary = summarize(build_opinions(), questions, min_writers=2)

        # p-2 と p-3 がどの論点にも入っていない
        assert summary["uncovered_opinion_ratio"] == pytest.approx(0.5)
        # user-c の声はどの論点にも届いていない（user-a は p-1 が入っている）
        assert summary["uncovered_writer_ratio"] == pytest.approx(1 / 3)

    def test_counts_questions_with_fewer_writers_than_k(self):
        """書き手がk人未満の論点の数を数える"""
        questions = [
            QuestionSupport(id="q-1", support_ids=["p-1", "p-2"]),
            QuestionSupport(id="q-2", support_ids=["p-1", "s-1"]),
        ]

        summary = summarize(build_opinions(), questions, min_writers=2)

        assert summary["small_question_count"] == 1

    def test_reports_support_overlap_by_jaccard(self):
        """支える意見の重なりの平均と最大をJaccardで出す"""
        questions = [
            QuestionSupport(id="q-1", support_ids=["p-1", "p-2"]),
            QuestionSupport(id="q-2", support_ids=["p-1", "s-1"]),
            QuestionSupport(id="q-3", support_ids=["p-3"]),
        ]

        summary = summarize(build_opinions(), questions, min_writers=1)

        # q1-q2 = 1/3、q1-q3 = 0、q2-q3 = 0
        assert summary["support_jaccard_mean"] == pytest.approx(1 / 9)
        assert summary["support_jaccard_max"] == pytest.approx(1 / 3)

    def test_reports_max_similarity_between_questions(self):
        """論点の埋め込みを渡すと論点どうしの類似度の最大値を出す"""
        questions = [
            QuestionSupport(id="q-1", support_ids=["p-1"]),
            QuestionSupport(id="q-2", support_ids=["s-1"]),
        ]
        question_embeddings = np.array([[1.0, 0.0], [0.6, 0.8]])

        summary = summarize(
            build_opinions(),
            questions,
            min_writers=1,
            question_embeddings=question_embeddings,
        )

        assert summary["question_similarity_max"] == pytest.approx(0.6)


class TestAssignBySimilarity:
    def test_assigns_to_nearest_question_above_minimum(self):
        """各意見を最も近い論点に割り当て下限未満なら割り当てない"""
        opinions = build_opinions()
        opinion_embeddings = np.array([[1.0, 0.0], [0.9, 0.1], [0.0, 1.0], [-1.0, 0.0]])
        question_embeddings = np.array([[1.0, 0.0], [0.0, 1.0]])

        questions = assign_by_similarity(
            opinions,
            opinion_embeddings,
            ["q-1", "q-2"],
            question_embeddings,
            min_similarity=0.5,
        )

        assert [(q.id, q.support_ids) for q in questions] == [
            ("q-1", ["p-1", "p-2"]),
            ("q-2", ["s-1"]),
        ]

    def test_returns_empty_when_there_are_no_questions(self):
        """論点が1つも無い方式（クラスタがすべて書き手 k 人未満）では、何も割り当てずに空を返す"""
        opinions = build_opinions()
        opinion_embeddings = np.array([[1.0, 0.0], [0.9, 0.1], [0.0, 1.0], [-1.0, 0.0]])

        questions = assign_by_similarity(
            opinions,
            opinion_embeddings,
            [],
            # 埋め込む文が無いと、埋め込みモデルは1次元の空配列を返す
            np.array([]),
            min_similarity=0.5,
        )

        assert questions == []
