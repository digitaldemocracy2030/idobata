/**
 * 参考資料セクション（issue #200）
 *
 * 目的: テーマ詳細ページで、テーマの主催者が登録した参考資料を参加者が読めるようにする。
 *       チャットの AI はこれらの資料を前提に対話するため、AI が何を前提に話しているかを
 *       参加者自身が確かめられるようにする。
 * 仕様: - 資料の一覧（資料名と要約）を表示し、資料を押すと（Provider が持つ）ドロワーが開く
 *       - 資料が0件のときは、何も表示しない
 * 前提: ReferenceDocumentsProvider の中に置く（資料の取得とドロワーは Provider が持つ）
 */
import SectionHeading from "../common/SectionHeading";
import { useReferenceDocuments } from "./ReferenceDocumentsProvider";

const ReferenceDocumentsSection = () => {
  const { documents, openDocument } = useReferenceDocuments();

  if (documents.length === 0) {
    return null;
  }

  return (
    <div className="mb-8">
      <SectionHeading title={`参考資料（${documents.length}件）`} />
      <p className="mb-3 text-sm text-zinc-600">
        このテーマの主催者が登録した資料です。AI
        はこれらの資料を前提に対話します。
      </p>
      <ul className="space-y-2">
        {documents.map((document) => (
          <li key={document._id}>
            <button
              type="button"
              onClick={() => openDocument(document)}
              className="w-full rounded-lg border border-zinc-200 bg-white p-3 text-left hover:bg-zinc-50"
            >
              <span className="block font-medium text-zinc-800">
                {document.fileName}
              </span>
              <span className="mt-1 block truncate text-sm text-zinc-600">
                {document.sourceGuide
                  ? document.sourceGuide.summary
                  : "要約を準備しています。資料を押すと全文を読めます。"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ReferenceDocumentsSection;
