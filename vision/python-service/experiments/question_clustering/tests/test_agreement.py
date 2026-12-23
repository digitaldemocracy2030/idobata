"""
agreement モジュールのテスト

目的: 2つの分け方（例: 埋め込みモデル違い、または正解の話題）の一致度を、
      共通する意見の ID だけで ARI として測れることを確かめる。
前提: 意見の ID とクラスタ番号は架空のものを使う。
"""

import pytest

from question_clustering.agreement import label_agreement


class TestLabelAgreement:
    def test_same_partition_with_different_numbers_is_full_agreement(self):
        """番号の付け方が違っても、同じ分け方なら一致度は 1"""
        first = {"p-1": 0, "p-2": 0, "p-3": 1, "p-4": 1}
        second = {"p-1": 5, "p-2": 5, "p-3": 2, "p-4": 2}

        assert label_agreement(first, second) == pytest.approx(1.0)

    def test_uses_only_common_ids(self):
        """片方にしか無い意見は比べない"""
        first = {"p-1": 0, "p-2": 0, "p-3": 1, "p-4": 1, "p-5": 0}
        second = {"p-1": 1, "p-2": 1, "p-3": 0, "p-4": 0, "p-9": 3}

        assert label_agreement(first, second) == pytest.approx(1.0)

    def test_different_partition_is_less_than_one(self):
        """分け方が違えば一致度は 1 未満"""
        first = {"p-1": 0, "p-2": 0, "p-3": 1, "p-4": 1}
        second = {"p-1": 0, "p-2": 1, "p-3": 0, "p-4": 1}

        assert label_agreement(first, second) < 1.0

    def test_raises_without_common_ids(self):
        """共通する意見が無ければ比べられないので例外にする"""
        with pytest.raises(ValueError):
            label_agreement({"p-1": 0}, {"p-2": 0})
