"""
opinions モジュールのテスト

目的: テーマのエクスポート JSON から、意見（課題・解決策）と書き手、既存方式の論点と根拠を
      正しく取り出せることを確かめる。
前提: テストデータはすべて架空の文言である。
"""

from question_clustering.opinions import (
    baseline_questions,
    first_sentence,
    load_opinions,
)


def build_export() -> dict:
    """書き手2人のチャットと、インポートした投稿1件を持つ、架空のテーマのエクスポートを作る"""
    return {
        "chatThreads": [
            {"_exportId": "thread-a", "userId": "user-a"},
            {"_exportId": "thread-b", "userId": "user-b"},
        ],
        "importedItems": [{"_exportId": "import-1"}],
        "problems": [
            {
                "_exportId": "p-1",
                "statement": "バスの本数が少なく通院に困る。この課題は、ユーザーが通院の話をした際に述べたものである。",
                "sourceOriginId": "thread-a",
            },
            {
                "_exportId": "p-2",
                "statement": "夜の便がなくなり帰れない。",
                "sourceOriginId": "import-1",
            },
        ],
        "solutions": [
            {
                "_exportId": "s-1",
                "statement": "乗合タクシーを走らせる。",
                "sourceOriginId": "thread-b",
            }
        ],
        "sharpQuestions": [
            {"_exportId": "q-1", "questionText": "どうすれば通院の足を守れるか？"},
            {"_exportId": "q-2", "questionText": "どうすれば夜の移動を支えられるか？"},
        ],
        "questionLinks": [
            {"questionId": "q-1", "linkedItemId": "p-1", "relevanceScore": 0.9},
            {"questionId": "q-1", "linkedItemId": "s-1", "relevanceScore": 0.8},
            # 関連度が基準（0.8）未満の紐付けは根拠に数えない
            {"questionId": "q-1", "linkedItemId": "p-2", "relevanceScore": 0.6},
            # 関連度が無い紐付けも根拠に数えない
            {"questionId": "q-2", "linkedItemId": "p-2", "relevanceScore": None},
        ],
    }


class TestLoadOpinions:
    def test_extracts_problems_and_solutions_with_type(self):
        """課題と解決策を種類つきで取り出す"""
        opinions = load_opinions(build_export())

        assert [(o.id, o.type) for o in opinions] == [
            ("p-1", "problem"),
            ("p-2", "problem"),
            ("s-1", "solution"),
        ]

    def test_chat_opinion_writer_is_thread_user(self):
        """チャット由来の意見の書き手はスレッドのuserIdになる"""
        opinions = {o.id: o for o in load_opinions(build_export())}

        assert opinions["p-1"].writer == "user-a"
        assert opinions["s-1"].writer == "user-b"

    def test_imported_item_counts_as_one_writer(self):
        """インポート由来の意見は投稿1件を1人の書き手として数える"""
        opinions = {o.id: o for o in load_opinions(build_export())}

        assert opinions["p-2"].writer == "imported:import-1"

    def test_raises_when_origin_is_missing(self):
        """起点が見つからない意見は例外にする"""
        export = build_export()
        export["problems"][0]["sourceOriginId"] = "missing"

        try:
            load_opinions(export)
        except ValueError as error:
            assert "missing" in str(error)
        else:
            raise AssertionError("起点が無い意見を見逃した")


class TestFirstSentence:
    def test_returns_text_up_to_first_period(self):
        """最初の句点までを返す"""
        assert (
            first_sentence("バスが少ない。この課題は、ユーザーが述べたものである。")
            == "バスが少ない。"
        )

    def test_returns_whole_text_without_period(self):
        """句点が無ければ全文を返す"""
        assert first_sentence("バスが少ない") == "バスが少ない"


class TestBaselineQuestions:
    def test_uses_only_links_at_or_above_threshold(self):
        """関連度0点8以上の紐付けだけを根拠にする"""
        questions = {q.id: q for q in baseline_questions(build_export())}

        assert questions["q-1"].text == "どうすれば通院の足を守れるか？"
        assert questions["q-1"].support_ids == ["p-1", "s-1"]
        assert questions["q-2"].support_ids == []
