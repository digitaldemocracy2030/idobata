/**
 * 会話の始め方の案内（issue #204）
 *
 * 目的: 何から話せばよいか迷う参加者に、短い案内と、押すとその文をそのまま送るボタンを出す。
 * 注意: 出すかどうかは呼び出し元（ChatSheet）が決める。参加者がまだ発言していないときだけ出す。
 */
import { Button } from "../../ui/button";

/** ボタンの文（表示順）。押すと、この文を参加者の発言として送る */
const CHAT_STARTER_MESSAGES = [
  "何から話せばいいか教えて",
  "困っていることを話したい",
  "アイデアを話したい",
];

interface ChatStartersProps {
  /** 押されたボタンの文を受け取る */
  onSelect: (message: string) => void;
  /** 送信中に押せなくする */
  disabled?: boolean;
}

export const ChatStarters = ({
  onSelect,
  disabled = false,
}: ChatStartersProps) => (
  <div className="px-3 py-2 xl:px-4 space-y-3">
    <p className="text-sm text-gray-700">
      思いついたことを、そのまま書いて大丈夫です。迷ったら、下から選んでください。
    </p>
    <div className="flex flex-col items-start gap-2">
      {CHAT_STARTER_MESSAGES.map((message) => (
        <Button
          key={message}
          type="button"
          variant="outline"
          size="sm"
          // outline の既定ではマウスを乗せると背景が accent（緑）になり文字が埋もれるため、背景と文字の色を指定する（issue #179）
          className="h-10 rounded-full border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-gray-900"
          disabled={disabled}
          onClick={() => onSelect(message)}
        >
          {message}
        </Button>
      ))}
    </div>
  </div>
);
