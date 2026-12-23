"""
2つの分け方の一致度

目的: 重要論点の生成方式を比べる実験（issue #277）で、埋め込みモデルを変えたときに
      クラスタの分け方がどれだけ変わるか、正解の話題とどれだけ合うかを測る。
指標: 調整ランド指数（ARI）。1 なら同じ分け方、0 前後ならでたらめな分け方と同程度。
注意: 2つの分け方に共通する意見の ID だけで比べる。共通する意見が無ければ例外にする。
"""

from sklearn.metrics import adjusted_rand_score


def label_agreement(first: dict[str, int], second: dict[str, int]) -> float:
    """意見の ID → クラスタ番号 の2つの対応から、共通する意見の ARI を返す"""
    common = sorted(first.keys() & second.keys())
    if not common:
        raise ValueError("2つの分け方に共通する意見がありません")
    return float(
        adjusted_rand_score([first[i] for i in common], [second[i] for i in common])
    )
