"""
テーマのエクスポート JSON から、意見と既存方式の論点を取り出す

目的: 重要論点の生成方式を比べる実験（issue #277）で、どの方式にも同じ入力（意見と書き手）を与え、
      既存方式の論点とその根拠（関連度 0.8 以上の紐付け）を同じ形で取り出す。
入力: 管理画面の「テーマのエクスポート」で書き出した JSON（idea-discussion/backend/types/themeExport.ts の ThemeExportData）。
注意: 書き手は、チャット由来の意見ならスレッドの userId、インポート由来の意見なら投稿1件を1人として数える。
      起点が見つからない意見はデータの不整合なので、推測で補わずに例外にする。
"""

from dataclasses import dataclass, field

# 既存方式で「関連あり」として使う関連度の基準。
# idea-discussion/backend/constants/questionLinkRelevance.ts の MIN_QUESTION_LINK_RELEVANCE_SCORE と同じ値にする
MIN_QUESTION_LINK_RELEVANCE_SCORE = 0.8

# インポート由来の意見の書き手に付ける接頭辞（チャットの userId と衝突させないため）
IMPORTED_WRITER_PREFIX = "imported:"

SENTENCE_END = "。"


@dataclass(frozen=True)
class Opinion:
    """1件の意見（課題または解決策）"""

    id: str
    type: str  # "problem" または "solution"
    text: str
    writer: str


@dataclass
class Question:
    """1つの論点と、それを支える意見の ID"""

    id: str
    text: str
    support_ids: list[str] = field(default_factory=list)


def load_opinions(export: dict) -> list[Opinion]:
    """
    エクスポートから課題・解決策を、書き手つきで取り出す。

    並び順は課題 → 解決策で、それぞれエクスポートの順を保つ。
    起点（sourceOriginId）がチャットにもインポートにも無い意見があれば ValueError にする。
    """
    writers = {
        thread["_exportId"]: thread["userId"]
        for thread in export.get("chatThreads", [])
    }
    for item in export.get("importedItems", []):
        writers[item["_exportId"]] = IMPORTED_WRITER_PREFIX + item["_exportId"]

    opinions = []
    for kind, key in (("problem", "problems"), ("solution", "solutions")):
        for record in export.get(key, []):
            origin = record["sourceOriginId"]
            if origin not in writers:
                raise ValueError(
                    f"{kind}({record['_exportId']}) の起点 {origin} がエクスポートにありません"
                )
            opinions.append(
                Opinion(
                    id=record["_exportId"],
                    type=kind,
                    text=record["statement"],
                    writer=writers[origin],
                )
            )
    return opinions


def first_sentence(text: str) -> str:
    """
    意見文の最初の1文（最初の句点まで）を返す。

    抽出された意見文の後半には「この課題は、ユーザーが…」という経緯の説明が付くことがあり、
    埋め込みのまとまりを乱すため、比較の変種として最初の1文だけを埋め込めるようにする。
    """
    end = text.find(SENTENCE_END)
    return text if end == -1 else text[: end + 1]


def baseline_questions(export: dict) -> list[Question]:
    """
    既存方式の論点と、その根拠（関連度が基準以上の紐付け）を取り出す。

    関連度が無い（None）紐付けは、読む側と同じく根拠に数えない。
    """
    questions = {
        q["_exportId"]: Question(id=q["_exportId"], text=q["questionText"])
        for q in export.get("sharpQuestions", [])
    }
    for link in export.get("questionLinks", []):
        score = link.get("relevanceScore")
        if score is None or score < MIN_QUESTION_LINK_RELEVANCE_SCORE:
            continue
        questions[link["questionId"]].support_ids.append(link["linkedItemId"])
    return list(questions.values())
