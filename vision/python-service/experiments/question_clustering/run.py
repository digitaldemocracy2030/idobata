"""
重要論点の生成方式を比べる CLI

目的: 既存方式（課題の全件を LLM に渡して6個作る）と、クラスタリングで作る3方式（A/B/C）を、
      同じテーマのデータで比べる（issue #277）。
手順: 2段階に分かれる。間に「クラスタごとに論点文を作る」作業（LLM）を挟む。
  1. prepare: エクスポートの意見を埋め込み、3方式でクラスタに分ける。方式ごとに、論点の候補
     （代表的な意見と、論点文を作るための指示）を candidates_<方式>.json に書き出す。
  2. （論点文を作る）各候補について論点文を作り、questions_<方式>.json に
     [{"label": 候補の label, "question": "論点文"}] の形で保存する。
  3. evaluate: 既存方式と各方式を、論点の数・支える意見・拾われなかった意見・重複などで比べ、
     report.md に表として書き出す。
使い方（python-service/experiments で、PYTHONPATH=.:.. を付けて実行）:
  pip install -r question_clustering/requirements-experiment.txt
  python -m question_clustering.run prepare <export.json> <出力ディレクトリ> [--text full|first] [--scope all|problems]
  python -m question_clustering.run evaluate <export.json> <出力ディレクトリ> [--text full|first] [--scope all|problems]
  python -m question_clustering.run agreement <データセット.json> <出力ディレクトリ> [--text ...] [--scope ...]
  結果は <出力ディレクトリ>/<scope>-<text>-<embedder>/ に書き出す。
埋め込みモデル（--embedder）:
  - ruri（既定）: 手元のモデル。参加者の意見を外部に送らない
  - openrouter: 本番の既定（openai/text-embedding-3-small）。環境変数 OPENROUTER_API_KEY が要る。
    意見を外部に送るため、架空のデータにだけ使う
agreement: ruri と openrouter の分け方の一致度と、データセットの expectedTopics（正解の話題）との一致度を書き出す
クラスタに分ける対象（--scope）:
  - all: 課題と解決策をまとめてクラスタに分ける
  - problems: 課題だけでクラスタに分けて論点を作り、解決策は evaluate で最も近い論点に割り当てる。
    同じ話題が課題と解決策で別のクラスタに分かれ、ほぼ同じ論点が2つできるのを避けるための変種
注意: 参加者の意見を含むデータを扱う。埋め込みは手元のモデル（embedder.py）で行い、外部の API に送らない。
      出力ディレクトリはリポジトリの外に置くこと（結果をコミットしない）。
"""

import argparse
import json
from pathlib import Path

from question_clustering.agreement import label_agreement
from question_clustering.clustering import recommended_cluster_count
from question_clustering.embedder import (
    CLUSTERING_PREFIX,
    DOCUMENT_PREFIX,
    QUERY_PREFIX,
    LocalEmbedder,
    OpenRouterEmbedder,
)
from question_clustering.metrics import QuestionSupport, assign_by_similarity, summarize
from question_clustering.opinions import (
    Opinion,
    Question,
    baseline_questions,
    first_sentence,
    load_opinions,
)
from question_clustering.pipeline import (
    METHOD_IDS,
    METHOD_NAMES,
    attach_solutions,
    common_min_similarity,
    run_methods,
)

# 論点にする書き手の下限 k（ユーザーとの合意: k=3）
DEFAULT_MIN_WRITERS = 3

# 揺れを測る乱数の種
DEFAULT_SEEDS = [0, 1, 2, 3, 4]

# 論点文を作るときの指示（クラスタごとに、代表的な意見とあわせて LLM に渡す）
QUESTION_PROMPT = """次の意見は、ある話し合いのテーマに寄せられた意見のうち、内容が近いものを集めたまとまりです。
このまとまりが扱っている問題を、「どうすれば〜できるか？」（How Might We）形式の論点1つにしてください。
- 50〜100文字。参加者がひと目で読める平易な言葉にする
- 現状と、こうしたいという方向を述べ、具体的な手段・解決策は書かない
- 解決策の意見の立場が実際に分かれている場合だけ、「〜は望ましいだろうか？」という形にしてよい
- まとまりに含まれない話題を足さない"""


def _texts(opinions: list[Opinion], text_mode: str) -> list[str]:
    """埋め込む範囲（全文か、最初の1文か）に合わせて意見文を返す"""
    if text_mode == "first":
        return [first_sentence(o.text) for o in opinions]
    return [o.text for o in opinions]


def _label(opinion: Opinion) -> str:
    return "課題" if opinion.type == "problem" else "解決策"


# 埋め込みモデルの選択肢。openrouter は本番の既定（python-service と同じモデル）で、架空のデータにだけ使う
EMBEDDER_NAMES = ("ruri", "openrouter")

# openrouter を選んだときのモデル（本番の DEFAULT_EMBEDDING_MODEL と同じ）
OPENROUTER_EMBEDDING_MODEL = "openai/text-embedding-3-small"


def _build_embedder(name: str):
    """埋め込みモデルの名前から、埋め込みを作るオブジェクトを返す"""
    if name == "openrouter":
        return OpenRouterEmbedder(OPENROUTER_EMBEDDING_MODEL)
    return LocalEmbedder()


def prepare(
    export_path: Path,
    out_dir: Path,
    text_mode: str,
    scope: str,
    min_writers: int,
    embedder_name: str,
) -> None:
    """意見を埋め込み、3方式でクラスタに分け、論点の候補・揺れ・意見ごとのクラスタ番号を書き出す"""
    export = json.loads(export_path.read_text(encoding="utf-8"))
    opinions = load_opinions(export)
    if scope == "problems":
        opinions = [o for o in opinions if o.type == "problem"]
    embedder = _build_embedder(embedder_name)
    embeddings = embedder.encode(_texts(opinions, text_mode), CLUSTERING_PREFIX)
    n_clusters = recommended_cluster_count(len(opinions))

    results = run_methods(opinions, embeddings, n_clusters, min_writers, DEFAULT_SEEDS)

    out_dir.mkdir(parents=True, exist_ok=True)
    by_id = {o.id: o for o in opinions}
    stability = {"scope": scope, "n_opinions": len(opinions), "n_clusters": n_clusters}
    for method, result in results.items():
        stability[method] = {
            "question_counts": result.question_counts,
            "ari_mean": result.ari_mean,
        }
        # 論点文は最初の種の結果から作る（揺れは stability.json で別に示す）
        first_run = result.runs[0]
        # 埋め込みモデル違いの一致度を測るため、意見ごとのクラスタ番号も書き出す
        (out_dir / f"labels_{method}.json").write_text(
            json.dumps(
                {
                    o.id: int(label)
                    for o, label in zip(opinions, first_run.labels, strict=True)
                },
                ensure_ascii=False,
                indent=1,
            ),
            encoding="utf-8",
        )
        candidates = [
            {
                "label": c.label,
                "opinion_count": len(c.member_ids),
                "writer_count": c.writer_count,
                "member_ids": c.member_ids,
                "representatives": [
                    f"[{_label(by_id[i])}] {by_id[i].text}"
                    for i in c.representative_ids
                ],
            }
            for c in first_run.candidates
        ]
        (out_dir / f"candidates_{method}.json").write_text(
            json.dumps(
                {
                    "method": METHOD_NAMES[method],
                    "seed": first_run.seed,
                    "prompt": QUESTION_PROMPT,
                    "candidates": candidates,
                },
                ensure_ascii=False,
                indent=1,
            ),
            encoding="utf-8",
        )
    (out_dir / "stability.json").write_text(
        json.dumps(stability, ensure_ascii=False, indent=1), encoding="utf-8"
    )


def _format_spread(spread: dict) -> str:
    """最小・中央値・最大を「a / b / c」にする。論点が無い方式は「-」にする"""
    if spread["median"] is None:
        return "-"
    return f"{spread['min']} / {spread['median']:g} / {spread['max']}"


def _row(name: str, summary: dict) -> str:
    """指標を表の1行にする"""
    similarity = summary.get("question_similarity_max")
    return (
        f"| {name} | {summary['question_count']} "
        f"| {_format_spread(summary['support_opinions'])} "
        f"| {_format_spread(summary['support_writers'])} "
        f"| {summary['uncovered_opinion_ratio']:.0%} "
        f"| {summary['uncovered_writer_ratio']:.0%} "
        f"| {summary['small_question_count']} "
        f"| {summary['support_jaccard_mean']:.2f} / {summary['support_jaccard_max']:.2f} "
        f"| {'-' if similarity is None else f'{similarity:.2f}'} |"
    )


TABLE_HEADER = (
    "| 方式 | 論点の数 | 支える意見の件数（最小/中央値/最大） | 支える書き手の人数（同） "
    "| 拾われなかった意見 | 声が届かなかった書き手 | 書き手k人未満の論点 "
    "| 意見の重なり Jaccard（平均/最大） | 論点どうしの類似度の最大 |\n"
    "|---|---|---|---|---|---|---|---|---|"
)


def evaluate(
    export_path: Path, out_dir: Path, scope: str, min_writers: int, embedder_name: str
) -> None:
    """既存方式と、論点文を作った各方式を比べて report.md に書き出す"""
    export = json.loads(export_path.read_text(encoding="utf-8"))
    opinions = load_opinions(export)
    embedder = _build_embedder(embedder_name)
    # 共通の物差しでは、論点を問い（検索クエリ）、意見を答えの候補（検索文書）として近さを測る
    opinion_embeddings = embedder.encode([o.text for o in opinions], DOCUMENT_PREFIX)

    baseline = baseline_questions(export)
    question_sets = {"既存方式": baseline}
    for method in METHOD_IDS:
        candidates = json.loads(
            (out_dir / f"candidates_{method}.json").read_text(encoding="utf-8")
        )["candidates"]
        written = {
            q["label"]: q["question"]
            for q in json.loads(
                (out_dir / f"questions_{method}.json").read_text(encoding="utf-8")
            )
        }
        missing = [c["label"] for c in candidates if c["label"] not in written]
        if missing:
            raise ValueError(
                f"questions_{method}.json に label {missing} の論点文がありません"
            )
        question_sets[METHOD_NAMES[method]] = [
            # クラスタ方式の根拠は、クラスタに属する意見そのもの
            Question(
                id=f"{method}-{c['label']}",
                text=written[c["label"]],
                support_ids=c["member_ids"],
            )
            for c in candidates
        ]

    question_embeddings = {
        name: embedder.encode([q.text for q in questions], QUERY_PREFIX)
        for name, questions in question_sets.items()
    }
    min_similarity = common_min_similarity(
        baseline, opinions, opinion_embeddings, question_embeddings["既存方式"]
    )
    if scope == "problems":
        # 課題だけから作った論点に、解決策を共通の物差しと同じ下限で割り当てる
        for name, questions in list(question_sets.items()):
            if name == "既存方式":
                continue
            question_sets[name] = attach_solutions(
                questions,
                opinions,
                opinion_embeddings,
                question_embeddings[name],
                min_similarity,
            )

    own_rows, common_rows = [], []
    for name, questions in question_sets.items():
        embeddings = question_embeddings[name]
        own = [QuestionSupport(id=q.id, support_ids=q.support_ids) for q in questions]
        own_rows.append(_row(name, summarize(opinions, own, min_writers, embeddings)))
        common = assign_by_similarity(
            opinions,
            opinion_embeddings,
            [q.id for q in questions],
            embeddings,
            min_similarity,
        )
        common_rows.append(
            _row(name, summarize(opinions, common, min_writers, embeddings))
        )

    report = "\n".join(
        [
            (
                f"# 重要論点の生成方式の比較（意見 {len(opinions)} 件、"
                f"書き手 {len({o.writer for o in opinions})} 人、k={min_writers}、"
                f"クラスタに分ける対象: {scope}）"
            ),
            "",
            (
                "## 各方式が自分で示す根拠（既存方式: 関連度0.8以上の紐付け、クラスタ方式: クラスタへの所属"
                "。対象が problems のときは、あとから割り当てた解決策を含む）"
            ),
            "",
            TABLE_HEADER,
            *own_rows,
            "",
            (
                f"## 共通の物差し（各意見を最も近い論点に割り当て。下限 {min_similarity:.3f} は"
                "既存方式の紐付けの類似度の中央値）"
            ),
            "",
            TABLE_HEADER,
            *common_rows,
            "",
            "## 論点文",
            "",
            *[
                line
                for name, questions in question_sets.items()
                for line in [f"### {name}", *[f"- {q.text}" for q in questions], ""]
            ],
        ]
    )
    (out_dir / "report.md").write_text(report, encoding="utf-8")


def agreement(export_path: Path, out_root: Path, scope: str, text_mode: str) -> None:
    """
    埋め込みモデル（ruri と openrouter）の分け方の一致度と、正解の話題との一致度を agreement.md に書き出す

    正解の話題は、データセットの expectedTopics（意見の ID → 話題の名前）から読む。架空のデータセットだけが持つ。
    """
    export = json.loads(export_path.read_text(encoding="utf-8"))
    topic_ids: dict[str, int] = {}
    truth = {
        opinion_id: topic_ids.setdefault(topic, len(topic_ids))
        for opinion_id, topic in export["expectedTopics"].items()
    }
    rows = []
    for method in METHOD_IDS:
        labels = {
            name: json.loads(
                (
                    out_root / f"{scope}-{text_mode}-{name}" / f"labels_{method}.json"
                ).read_text(encoding="utf-8")
            )
            for name in EMBEDDER_NAMES
        }
        rows.append(
            f"| {METHOD_NAMES[method]} "
            f"| {label_agreement(labels['ruri'], labels['openrouter']):.2f} "
            f"| {label_agreement(labels['ruri'], truth):.2f} "
            f"| {label_agreement(labels['openrouter'], truth):.2f} |"
        )
    report = "\n".join(
        [
            f"# 埋め込みモデルによる分け方の違い（{scope}-{text_mode}、正解の話題 {len(topic_ids)} 個）",
            "",
            "| 方式 | ruri と openrouter の一致度（ARI） | ruri と正解の話題 | openrouter と正解の話題 |",
            "|---|---|---|---|",
            *rows,
        ]
    )
    (out_root / f"agreement-{scope}-{text_mode}.md").write_text(
        report, encoding="utf-8"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    parser.add_argument("command", choices=["prepare", "evaluate", "agreement"])
    parser.add_argument("export", type=Path, help="テーマのエクスポート JSON")
    parser.add_argument("out_dir", type=Path, help="出力ディレクトリ（リポジトリの外）")
    parser.add_argument(
        "--text",
        choices=["full", "first"],
        default="full",
        help="埋め込む範囲（全文か最初の1文か）",
    )
    parser.add_argument(
        "--scope",
        choices=["all", "problems"],
        default="all",
        help="クラスタに分ける対象（課題と解決策か、課題だけか）",
    )
    parser.add_argument("--min-writers", type=int, default=DEFAULT_MIN_WRITERS)
    parser.add_argument(
        "--embedder",
        choices=EMBEDDER_NAMES,
        default="ruri",
        help="埋め込みモデル（ruri: 手元、openrouter: 本番の既定。参加者の意見を外部に送るため架空のデータにだけ使う）",
    )
    args = parser.parse_args()

    if args.command == "agreement":
        agreement(args.export, args.out_dir, args.scope, args.text)
        return
    out_dir = args.out_dir / f"{args.scope}-{args.text}-{args.embedder}"
    if args.command == "prepare":
        prepare(
            args.export, out_dir, args.text, args.scope, args.min_writers, args.embedder
        )
    else:
        evaluate(args.export, out_dir, args.scope, args.min_writers, args.embedder)


if __name__ == "__main__":
    main()
