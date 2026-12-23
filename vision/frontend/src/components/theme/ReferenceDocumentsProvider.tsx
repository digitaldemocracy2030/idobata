/**
 * 参考資料の Provider（issue #200, #222）
 *
 * 目的: テーマの参考資料の一覧の取得と、資料を読むドロワーの開閉を1か所で持ち、
 *       参考資料セクション（一覧）とチャット（AI の発言中の資料名のリンク）のどちらからも
 *       同じドロワーを開けるようにする。
 * 仕様: - 一覧を取得し、`useReferenceDocuments` で資料の一覧と「資料を開く」操作を渡す
 *       - ドロワーは PC（幅 1280px 以上）では右から、それ以外では下から出す
 *       - 本文は「全文」を開いたときに取得する。取得に失敗したら、開き直すと取り直す
 *       - 本文の応答は、その応答を求めたときから資料を開き直していない場合だけ反映する
 *         （遅れた応答で、別の資料や、開き直した同じ資料の古い本文を表示しないため）
 *       - 一覧の取得に失敗したときは、資料が無いものとして扱う（資料はテーマの補足であり、
 *         取得の失敗でページ全体の表示を妨げないため）
 *       - AI の引用（[資料N-段落M]）から開いたときは、全文を開いて引用した段落を強調し、その位置までスクロールする。
 *         引用の後に本文が編集されていた（本文の版が違う）ときは、段落を強調せずにそのことを知らせる（issue #273）
 * 注意: Provider の外では、資料名のリンクを出さない（`useOptionalReferenceDocuments` が null を返す）
 */
import { X } from "lucide-react";
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import {
  type ReferenceDocumentSummary,
  apiClient,
} from "../../services/api/apiClient";
import type { ReferenceCitation } from "../../types";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../ui/base/sheet";

interface ReferenceDocumentsProviderProps {
  themeId: string;
  children: ReactNode;
}

/** 子から使える、参考資料の一覧と操作 */
interface ReferenceDocumentsContextValue {
  /** テーマの参考資料の一覧 */
  documents: ReferenceDocumentSummary[];
  /** 資料のドロワーを、ソースガイドを表示した状態で開く */
  openDocument: (document: ReferenceDocumentSummary) => void;
  /** 引用が指す資料のドロワーを、全文を表示して引用した段落を強調した状態で開く（issue #273） */
  openCitation: (
    document: ReferenceDocumentSummary,
    citation: ReferenceCitation
  ) => void;
}

const ReferenceDocumentsContext =
  createContext<ReferenceDocumentsContextValue | null>(null);

/** Provider の外では null を返す（チャットなど、資料が無い画面でも使えるようにするため） */
export const useOptionalReferenceDocuments = () =>
  useContext(ReferenceDocumentsContext);

/** Provider の外で使われたら、すぐに失敗させる */
export const useReferenceDocuments = () => {
  const value = useOptionalReferenceDocuments();
  if (value === null) {
    throw new Error(
      "useReferenceDocuments は ReferenceDocumentsProvider の中で使ってください"
    );
  }
  return value;
};

/** ドロワーで表示している内容 */
type DrawerTab = "guide" | "fullText";

/**
 * 本文の読み込みの状態
 * - idle: まだ読み込んでいない
 * - loading: 読み込み中
 * - loaded: 読み込み済み
 * - failed: 読み込みに失敗した
 */
type FullTextState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "loaded"; paragraphs: string[]; textRevision: number }
  | { kind: "failed" };

/** PC とみなす画面幅（チャットの固定パネルと同じ基準） */
const DESKTOP_MEDIA_QUERY = "(min-width: 1280px)";

const ReferenceDocumentsProvider = ({
  themeId,
  children,
}: ReferenceDocumentsProviderProps) => {
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const [documents, setDocuments] = useState<ReferenceDocumentSummary[]>([]);
  const [openedDocument, setOpenedDocument] =
    useState<ReferenceDocumentSummary | null>(null);
  const [tab, setTab] = useState<DrawerTab>("guide");
  const [fullText, setFullText] = useState<FullTextState>({ kind: "idle" });
  // 引用から開いたときの、引用した段落。資料名やソースガイドから開いたときは null
  const [citation, setCitation] = useState<ReferenceCitation | null>(null);
  // 強調した段落。本文を読み込んだあとに、この段落までスクロールする
  const citedParagraphRef = useRef<HTMLParagraphElement | null>(null);
  // ドロワーを開いた・閉じた回数。本文の応答が届いたときに、求めたときから開き直していないかを確かめる
  // （資料の ID だけでは、同じ資料を閉じて開き直したときの遅れた応答を見分けられないため）
  const openingGenerationRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    // テーマが変わったら、前のテーマの資料を表示しない
    setDocuments([]);
    setOpenedDocument(null);
    openingGenerationRef.current += 1;
    apiClient.getReferenceDocuments(themeId).then((result) => {
      if (cancelled) return;
      if (result.isOk()) {
        setDocuments(result.value.documents);
        return;
      }
      console.error(
        "Failed to fetch reference documents for theme %s:",
        themeId,
        result.error
      );
    });
    return () => {
      cancelled = true;
    };
  }, [themeId]);

  /** 資料のドロワーを、ソースガイドを表示した状態で開く */
  const openDrawer = (document: ReferenceDocumentSummary) => {
    openingGenerationRef.current += 1;
    setOpenedDocument(document);
    setTab("guide");
    setFullText({ kind: "idle" });
    setCitation(null);
  };

  /** 資料の本文を取得する。応答を待つ間にドロワーを開き直していたら反映しない */
  const loadFullText = async (targetId: string) => {
    const generation = openingGenerationRef.current;
    setFullText({ kind: "loading" });
    const result = await apiClient.getReferenceDocument(themeId, targetId);
    // 応答を待つ間に、ドロワーを閉じたり資料を開き直したりしていたら反映しない
    if (openingGenerationRef.current !== generation) return;
    if (result.isOk()) {
      setFullText({
        kind: "loaded",
        paragraphs: result.value.paragraphs,
        textRevision: result.value.textRevision,
      });
      return;
    }
    console.error(
      "Failed to fetch reference document %s:",
      targetId,
      result.error
    );
    setFullText({ kind: "failed" });
  };

  /** 引用が指す資料のドロワーを、全文を表示した状態で開く */
  const openCitation = (
    document: ReferenceDocumentSummary,
    target: ReferenceCitation
  ) => {
    openingGenerationRef.current += 1;
    setOpenedDocument(document);
    setTab("fullText");
    setCitation(target);
    void loadFullText(document._id);
  };

  /** ドロワーを閉じる */
  const closeDrawer = () => {
    openingGenerationRef.current += 1;
    setOpenedDocument(null);
    setCitation(null);
  };

  // 引用した段落を強調して表示したら、その段落までスクロールする。
  // 読み込み中にソースガイドへ切り替えていた場合は、全文に戻ったときにスクロールする
  useEffect(() => {
    if (tab === "fullText" && fullText.kind === "loaded" && citation !== null) {
      citedParagraphRef.current?.scrollIntoView({ block: "center" });
    }
  }, [tab, fullText, citation]);

  /** 「全文」に切り替え、まだ読み込んでいなければ（または前回失敗していれば）本文を取得する */
  const showFullText = async () => {
    setTab("fullText");
    if (
      openedDocument === null ||
      fullText.kind === "loading" ||
      fullText.kind === "loaded"
    ) {
      return;
    }
    await loadFullText(openedDocument._id);
  };

  /** ドロワーの「全文」の中身を描画する */
  const renderFullText = () => {
    switch (fullText.kind) {
      case "idle":
      case "loading":
        return <p className="text-sm text-zinc-500">読み込み中...</p>;
      case "failed":
        return (
          <p className="text-sm text-red-600" role="alert">
            資料の本文を読み込めませんでした。
          </p>
        );
      case "loaded": {
        // 引用した版と今の版が同じときだけ、段落番号が同じ段落を指す
        const isCitationCurrent =
          citation !== null && citation.textRevision === fullText.textRevision;
        return (
          <div className="space-y-2">
            {citation !== null && !isCitationCurrent && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                この回答の後に資料が更新されたため、引用した箇所を示せません。
              </p>
            )}
            {fullText.paragraphs.map((paragraph, index) => {
              const isCited =
                isCitationCurrent && citation.paragraphIndex === index;
              return (
                <p
                  // biome-ignore lint/suspicious/noArrayIndexKey: 段落番号が段落を指す識別子のため
                  key={index}
                  ref={isCited ? citedParagraphRef : undefined}
                  aria-current={isCited ? "true" : undefined}
                  className={`whitespace-pre-wrap text-sm leading-relaxed text-zinc-800 ${
                    isCited ? "rounded bg-yellow-100 px-1" : ""
                  }`}
                >
                  {paragraph}
                </p>
              );
            })}
          </div>
        );
      }
      default: {
        const _exhaustive: never = fullText;
        return _exhaustive;
      }
    }
  };

  /** タブのボタンの見た目（選んでいるタブを強調する） */
  const tabClassName = (target: DrawerTab) =>
    `px-3 py-2 text-sm font-medium border-b-2 ${
      tab === target
        ? "border-blue-600 text-blue-700"
        : "border-transparent text-zinc-500 hover:text-zinc-700"
    }`;

  const contextValue: ReferenceDocumentsContextValue = {
    documents,
    openDocument: openDrawer,
    openCitation,
  };

  return (
    <ReferenceDocumentsContext.Provider value={contextValue}>
      {children}
      <Sheet
        open={openedDocument !== null}
        onOpenChange={(open) => {
          if (!open) closeDrawer();
        }}
      >
        {openedDocument && (
          <SheetContent
            side={isDesktop ? "right" : "bottom"}
            className={
              isDesktop
                ? "w-full overflow-y-auto sm:max-w-xl"
                : "h-[85vh] overflow-y-auto"
            }
          >
            <SheetHeader className="mb-2">
              <div className="flex items-center justify-between gap-2">
                <SheetTitle className="text-base font-semibold text-zinc-800">
                  {openedDocument.fileName}
                </SheetTitle>
                <SheetClose className="rounded-sm opacity-70 hover:opacity-100">
                  <X className="h-4 w-4" />
                  <span className="sr-only">閉じる</span>
                </SheetClose>
              </div>
              <SheetDescription className="text-xs text-zinc-500">
                {openedDocument.charCount.toLocaleString("ja-JP")}字
              </SheetDescription>
            </SheetHeader>

            <div className="mb-4 flex border-b border-zinc-200">
              <button
                type="button"
                aria-pressed={tab === "guide"}
                className={tabClassName("guide")}
                onClick={() => setTab("guide")}
              >
                ソースガイド
              </button>
              <button
                type="button"
                aria-pressed={tab === "fullText"}
                className={tabClassName("fullText")}
                onClick={showFullText}
              >
                全文
              </button>
            </div>

            {tab === "guide" ? (
              openedDocument.sourceGuide ? (
                <div className="space-y-4">
                  <p className="text-sm leading-relaxed text-zinc-800">
                    {openedDocument.sourceGuide.summary}
                  </p>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-zinc-700">
                      主なトピック
                    </h3>
                    <ul className="flex flex-wrap gap-2">
                      {openedDocument.sourceGuide.topics.map((topic, index) => (
                        <li
                          // 同じトピックが重なってもキーが衝突しないよう、位置も含める
                          key={`${index}-${topic}`}
                          className="rounded-full bg-zinc-100 px-3 py-1 text-xs text-zinc-700"
                        >
                          {topic}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <p className="text-xs text-zinc-500">
                    ソースガイドは AI
                    が資料から作成した要約です。正確な内容は「全文」で確かめてください。
                  </p>
                </div>
              ) : (
                <p className="text-sm text-zinc-500">
                  要約を準備しています。「全文」で資料を読めます。
                </p>
              )
            ) : (
              renderFullText()
            )}
          </SheetContent>
        )}
      </Sheet>
    </ReferenceDocumentsContext.Provider>
  );
};

export default ReferenceDocumentsProvider;
