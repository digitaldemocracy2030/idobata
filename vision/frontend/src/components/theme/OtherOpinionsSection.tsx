/**
 * 「その他の意見」のセクション
 *
 * 目的: テーマ詳細ページの重要論点の一覧の後に、重要論点に拾われなかった意見の要約を表示する（issue #147）。
 *       少数の意見も、参加者が議論の場で目にできるようにする。
 *       onReact を渡すと、要約ごとに「私もそう思う」「自分の場合は少し違う」のボタンを出し、
 *       その要約を起点に対話を始められるようにする（issue #177）。
 * 注意: 要約が0件のとき（未生成、または k を満たすまとまりが無いとき）は、セクションごと表示しない。
 *       バックエンドは材料にした課題の ID を返さないため、要約から個々の意見へのリンクは置かない。
 */
import type { OpinionReaction } from "../../lib/opinionReaction";
import SectionHeading from "../common/SectionHeading";
import OpinionReactionButtons from "../question/OpinionReactionButtons";
import { Card, CardContent } from "../ui/card";

/** 「その他の意見」の1グループ（趣旨が近い意見をまとめた要約） */
export interface OtherOpinionGroup {
  /** グループの ID。要約を起点に対話を始めるときに送る */
  id: string;
  summary: string;
}

interface OtherOpinionsSectionProps {
  /** 最新の版のグループ */
  groups: OtherOpinionGroup[];
  /** 押された要約（グループ）と反応の種類を受け取る。渡さなければ反応ボタンを出さない */
  onReact?: (group: OtherOpinionGroup, reaction: OpinionReaction) => void;
  /** 反応ボタンを押せなくする（コメントを受け付けないテーマなど） */
  reactionDisabled?: boolean;
}

const OtherOpinionsSection = ({
  groups,
  onReact,
  reactionDisabled = false,
}: OtherOpinionsSectionProps) => {
  if (groups.length === 0) {
    return null;
  }

  return (
    <div className="mb-8">
      <SectionHeading title={`その他の意見（${groups.length}件）`} />
      <p className="mb-4 text-md text-zinc-800">
        重要論点には含まれなかった意見を、趣旨の近いものごとにまとめています。
      </p>
      <ul className="space-y-3">
        {groups.map((group) => (
          <li key={group.id}>
            <Card>
              <CardContent className="p-3 text-md text-zinc-800">
                {group.summary}
                {onReact && (
                  <div className="mt-3">
                    <OpinionReactionButtons
                      onReact={(reaction) => onReact(group, reaction)}
                      disabled={reactionDisabled}
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default OtherOpinionsSection;
