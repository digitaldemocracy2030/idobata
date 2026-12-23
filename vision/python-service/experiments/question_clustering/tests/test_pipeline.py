"""
pipeline モジュールのテスト

目的: 3方式を種ごとに実行して論点の候補と安定性をまとめる処理と、
      共通の物差しの下限（既存方式の紐付けの類似度の中央値）を決める処理を確かめる。
前提: 埋め込みの代わりに、3つの塊からなる架空の点を使う。書き手は塊ごとに4人ずつ。
"""

import numpy as np
import pytest

from question_clustering.opinions import Opinion, Question
from question_clustering.pipeline import (
    METHOD_IDS,
    attach_solutions,
    common_min_similarity,
    run_methods,
)


def build_theme(per_blob: int = 12, dim: int = 16):
    """3つの話題に、それぞれ4人が3件ずつ意見を書いた架空のテーマ"""
    rng = np.random.default_rng(0)
    centers = np.eye(3, dim) * 10
    embeddings = np.vstack(
        [c + rng.normal(scale=0.3, size=(per_blob, dim)) for c in centers]
    )
    topics = ["バスの本数", "運賃", "乗り継ぎ"]
    opinions = [
        Opinion(
            id=f"p-{t}-{i}",
            type="problem",
            text=f"{topics[t]}についての意見{i}",
            writer=f"user-{t}-{i % 4}",
        )
        for t in range(3)
        for i in range(per_blob)
    ]
    return opinions, embeddings


class TestRunMethods:
    def test_runs_every_method_and_finds_three_topics(self):
        """3方式すべてを実行し、どの方式も3つの話題を論点の候補にする"""
        opinions, embeddings = build_theme()

        results = run_methods(
            opinions, embeddings, n_clusters=3, min_writers=3, seeds=[0, 1]
        )

        assert set(results) == set(METHOD_IDS)
        for method in METHOD_IDS:
            assert len(results[method].runs[0].candidates) == 3

    def test_seeded_methods_run_once_per_seed_and_ward_runs_once(self):
        """乱数を使う方式は種の数だけ、乱数を使わない Ward 法は1回だけ実行する"""
        opinions, embeddings = build_theme()

        results = run_methods(
            opinions, embeddings, n_clusters=3, min_writers=3, seeds=[0, 1, 2]
        )

        assert [r.seed for r in results["A"].runs] == [0, 1, 2]
        assert [r.seed for r in results["C"].runs] == [0, 1, 2]
        assert [r.seed for r in results["B"].runs] == [None]

    def test_stability_reports_question_counts_and_agreement(self):
        """安定性として、種ごとの論点の数と、最初の種との一致度（ARI）の平均を出す"""
        opinions, embeddings = build_theme()

        results = run_methods(
            opinions, embeddings, n_clusters=3, min_writers=3, seeds=[0, 1]
        )

        assert results["A"].question_counts == [3, 3]
        # はっきり分かれた塊なので、種を変えても分け方は一致する
        assert results["A"].ari_mean == pytest.approx(1.0)
        # 1回しか実行しない方式には一致度が無い
        assert results["B"].ari_mean is None


class TestCommonMinSimilarity:
    def test_median_similarity_of_baseline_links(self):
        """既存方式の紐付け（意見と論点の組）の類似度の中央値を、共通の物差しの下限にする"""
        opinions = [
            Opinion(id="p-1", type="problem", text="本数が少ない", writer="user-a"),
            Opinion(id="p-2", type="problem", text="運賃が高い", writer="user-b"),
            Opinion(id="s-1", type="solution", text="乗合タクシー", writer="user-c"),
        ]
        opinion_embeddings = np.array([[1.0, 0.0], [0.6, 0.8], [0.0, 1.0]])
        questions = [
            Question(id="q-1", text="足をどう守るか", support_ids=["p-1", "p-2", "s-1"])
        ]
        question_embeddings = np.array([[1.0, 0.0]])

        # 類似度は p-1: 1.0、p-2: 0.6、s-1: 0.0 なので中央値は 0.6
        assert common_min_similarity(
            questions, opinions, opinion_embeddings, question_embeddings
        ) == pytest.approx(0.6)

    def test_raises_without_baseline_links(self):
        """既存方式に根拠が1件も無ければ、下限を決められないので例外にする"""
        opinions = [
            Opinion(id="p-1", type="problem", text="本数が少ない", writer="user-a")
        ]
        questions = [Question(id="q-1", text="足をどう守るか", support_ids=[])]

        with pytest.raises(ValueError):
            common_min_similarity(questions, opinions, np.eye(1), np.eye(1))


class TestAttachSolutions:
    def test_adds_each_solution_to_nearest_question_above_minimum(self):
        """解決策だけを、最も近い論点の根拠に足す。下限未満の解決策と、課題は足さない"""
        opinions = [
            Opinion(id="p-1", type="problem", text="本数が少ない", writer="user-a"),
            Opinion(id="s-1", type="solution", text="増便する", writer="user-b"),
            Opinion(id="s-2", type="solution", text="運賃を下げる", writer="user-c"),
            Opinion(id="s-3", type="solution", text="駅に花を植える", writer="user-d"),
        ]
        # p-1 は運賃の論点に最も近いが、課題なので足さない（課題はクラスタで決まる）
        opinion_embeddings = np.array([[0.0, 1.0], [1.0, 0.0], [0.0, 1.0], [-1.0, 0.0]])
        questions = [
            Question(id="q-本数", text="本数をどう保つか", support_ids=["p-1"]),
            Question(id="q-運賃", text="運賃をどう考えるか", support_ids=[]),
        ]
        question_embeddings = np.array([[1.0, 0.0], [0.0, 1.0]])

        attached = attach_solutions(
            questions,
            opinions,
            opinion_embeddings,
            question_embeddings,
            min_similarity=0.5,
        )

        assert [(q.id, q.support_ids) for q in attached] == [
            ("q-本数", ["p-1", "s-1"]),
            ("q-運賃", ["s-2"]),
        ]
