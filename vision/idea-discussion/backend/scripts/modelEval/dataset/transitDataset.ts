/**
 * 検証用データセット: 架空の「みどり野市」の路線バス
 *
 * 目的: パイプラインの既定モデルを見直す検証（issue #268）で、候補モデルに与える入力と正解を定める。
 * 内容: 架空の地方都市「みどり野市」で、路線バスの減便・廃止にどう向き合うかを話し合うテーマ。
 *       - chatThreads: チャットで寄せられた意見（extraction_chat / chat ステージの入力）
 *       - importedItems: SNS 投稿や意見募集の回答（extraction_import ステージの入力）
 *       - statements / questions / goldLinks: 後段ステージ（リンキング・レポート系）に与える固定データ
 * 注意: 地名・人物・出来事はすべて架空である。実在の参加者の発言や本番環境のデータは含めない。
 *       goldLinks に挙げない「論点と課題・解決策」の組み合わせは、関連なしを正解とする。
 *       p-17 と s-12 は、どの論点にも関連しない要素として、リンキングの誤判定を確かめるために置いている。
 */
import type { EvalDataset } from "./types.js";

export const transitDataset: EvalDataset = {
  id: "transit-midorino",
  theme: {
    title: "みどり野市の路線バスを、これからどう支えるか",
    description:
      "みどり野市では、運転手の不足と利用者の減少により、路線バスの減便や廃止が続いています。通院・通学・買い物などの日々の移動を、これからどう支えていくか。困っていることや、こうしたらよいというアイデアを聞かせてください。",
  },
  chatThreads: [
    {
      id: "chat-01",
      messages: [
        {
          role: "user",
          content: "母が通っている病院へのバスがなくなって困っています。",
        },
        {
          role: "assistant",
          content:
            "それは大変ですね。お母さまは今、どのようにして病院へ通われていますか？",
        },
        {
          role: "user",
          content:
            "私が仕事を休んで車で送っています。月に2回なので、そのたびに半日休みを取っています。",
        },
        {
          role: "assistant",
          content:
            "送迎のたびに半日の休みを取るのは負担が大きいですね。お母さまがご自身で通える方法があるとしたら、どんな形が望ましいと思われますか？",
        },
        {
          role: "user",
          content:
            "家の前まで来てくれる乗り合いのタクシーのようなものがあれば、母一人でも行けると思います。バス停まで坂を15分歩くのも、もう難しいので。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "通院に使っていたバス路線が廃止され、高齢の親が一人で病院へ通えなくなった",
        },
        {
          type: "problem",
          gist: "家族が仕事を休んで通院の送迎をしており、負担が大きい",
        },
        {
          type: "problem",
          gist: "バス停まで坂道を歩くのが高齢者には難しい",
        },
        {
          type: "solution",
          gist: "自宅の前まで迎えに来る乗り合いタクシー（デマンド交通）を導入する",
        },
      ],
    },
    {
      id: "chat-02",
      messages: [
        {
          role: "user",
          content: "高校生の息子の帰りのバスがありません。",
        },
        {
          role: "assistant",
          content: "帰りのバスがないのですね。何時ごろの便が必要になりますか？",
        },
        {
          role: "user",
          content:
            "部活が終わるのが18時半で、最終バスが18時10分なんです。毎日、私が駅まで迎えに行っています。",
        },
        {
          role: "assistant",
          content:
            "毎日のお迎えは大変ですね。同じように困っているご家庭は、周りにもいらっしゃいますか？",
        },
        {
          role: "user",
          content:
            "同じ部活の家庭はみんなそうです。19時台に1本でもあれば助かります。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "最終バスが部活の終了より早く、高校生が帰りのバスに乗れない",
        },
        {
          type: "problem",
          gist: "保護者が毎日、駅まで送迎しなければならない",
        },
        {
          type: "solution",
          gist: "部活後に間に合う19時台の便を設ける",
        },
      ],
    },
    {
      id: "chat-03",
      messages: [
        {
          role: "user",
          content:
            "そろそろ運転免許を返そうと思っているけど、返したらどこにも行けなくなる。",
        },
        {
          role: "assistant",
          content:
            "免許の返納を迷われているのですね。いま、車でよく出かける先はどこですか？",
        },
        {
          role: "user",
          content:
            "スーパーと、週1回の病院と、公民館の体操教室。バスは1日3本しかないし、運賃も往復で900円かかる。",
        },
        {
          role: "assistant",
          content:
            "本数の少なさと運賃の高さの両方が気がかりなのですね。どんな仕組みがあれば、免許を返しても安心できそうですか？",
        },
        {
          role: "user",
          content:
            "返納した人は安く乗れる定期券みたいなものがあればいい。あと、スーパーの送迎バスに病院も回ってもらえたら助かる。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "免許を返納すると移動手段がなくなるため、返納をためらっている",
        },
        {
          type: "problem",
          gist: "バスの本数が少なく、運賃も高い",
        },
        {
          type: "solution",
          gist: "免許を返納した人向けに、運賃を割り引く定期券を設ける",
        },
        {
          type: "solution",
          gist: "スーパーの送迎バスを病院にも回らせ、共同で運行する",
        },
      ],
    },
    {
      id: "chat-04",
      messages: [
        {
          role: "user",
          content: "バスの運転手をしています。現場はもう限界です。",
        },
        {
          role: "assistant",
          content:
            "現場で働く方の声をありがとうございます。どんなところに限界を感じていますか？",
        },
        {
          role: "user",
          content:
            "人が足りないので、休日出勤が当たり前になっています。若い人が入ってこないのは、給料が仕事のきつさに見合わないからだと思います。",
        },
        {
          role: "assistant",
          content:
            "人手不足と待遇の問題がつながっているのですね。若い人が入りやすくなるには、何が変わるとよいと思いますか？",
        },
        {
          role: "user",
          content:
            "大型二種免許の取得費用を市や会社が負担してくれれば、なりたい人はいると思います。あとは給料を上げること。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "運転手が不足し、休日出勤が常態化している",
        },
        {
          type: "problem",
          gist: "給料が仕事の負担に見合わず、若い人が運転手にならない",
        },
        {
          type: "solution",
          gist: "大型二種免許の取得費用を市や事業者が負担する",
        },
        {
          type: "solution",
          gist: "運転手の給料を引き上げる",
        },
      ],
    },
    {
      id: "chat-05",
      messages: [
        {
          role: "user",
          content: "時刻表が分かりにくいです。",
        },
        {
          role: "assistant",
          content:
            "どのような点が分かりにくいと感じますか？紙の時刻表と、ネットの情報のどちらでしょうか。",
        },
        {
          role: "user",
          content:
            "両方です。ネットの時刻表は改正前のままで、それを見てバス停に行ったら、もうその便はありませんでした。",
        },
        {
          role: "assistant",
          content:
            "古い情報のせいで乗れなかったのですね。どんな形で情報が届くと安心ですか？",
        },
        {
          role: "user",
          content:
            "バスがいまどこにいるか、遅れや運休も含めてスマホで分かるようにしてほしいです。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "時刻表が分かりにくく、ネットの時刻表が改正前のまま更新されていない",
        },
        {
          type: "solution",
          gist: "バスの現在地や遅れ・運休をスマホで確かめられるようにする",
        },
      ],
    },
    {
      id: "chat-06",
      messages: [
        {
          role: "user",
          content:
            "車いすを使っています。来るバスによって乗れたり乗れなかったりします。",
        },
        {
          role: "assistant",
          content:
            "乗れるかどうかが車両によって変わるのですね。乗れないのは、どんなバスのときですか？",
        },
        {
          role: "user",
          content:
            "床の低いノンステップバスなら乗れますが、古い車両だと段差があって無理です。どの便がノンステップかは、時刻表を見ても分かりません。",
        },
        {
          role: "assistant",
          content:
            "車両の種類が事前に分からないことも困りごとなのですね。ほかに、こうなるとよいと思うことはありますか？",
        },
        {
          role: "user",
          content:
            "全部の車両をノンステップにしてほしいです。すぐには無理なら、せめて時刻表にどの便がノンステップか書いてほしい。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "古い車両は段差があり、車いすの利用者が乗れない",
        },
        {
          type: "problem",
          gist: "どの便がノンステップバスかが時刻表で分からない",
        },
        {
          type: "solution",
          gist: "すべての車両をノンステップバスにする",
        },
        {
          type: "solution",
          gist: "時刻表にノンステップバスの便を明示する",
        },
      ],
    },
    {
      id: "chat-07",
      messages: [
        {
          role: "user",
          content:
            "うちの地区では、住民が交代で車を出して、お年寄りを買い物に連れて行っています。",
        },
        {
          role: "assistant",
          content:
            "地区のみなさんで支え合っているのですね。続けていくうえで、困っていることはありますか？",
        },
        {
          role: "user",
          content:
            "運転するのも60代、70代なので、あと数年で続けられなくなります。事故が起きたときの保険も心配です。",
        },
        {
          role: "assistant",
          content:
            "担い手の高齢化と、事故への備えが気がかりなのですね。どんな支えがあれば続けやすくなりますか？",
        },
        {
          role: "user",
          content:
            "市が保険料を出してくれて、車も貸してくれれば、もう少し若い人にも頼みやすいと思います。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "住民どうしの送迎の担い手が高齢化し、数年で続けられなくなる",
        },
        {
          type: "problem",
          gist: "住民の送迎で事故が起きたときの保険が心配",
        },
        {
          type: "solution",
          gist: "住民どうしの送迎に、市が保険料を負担し車両を貸し出す",
        },
      ],
    },
    {
      id: "chat-08",
      messages: [
        {
          role: "user",
          content: "特に意見というほどのことはないんですが。",
        },
        {
          role: "assistant",
          content:
            "気軽にお話しいただいて大丈夫です。ふだん、バスに乗られることはありますか？",
        },
        {
          role: "user",
          content:
            "たまに駅まで乗ります。電車に乗り継ぐとき、駅で30分くらい待つことが多いです。",
        },
        {
          role: "assistant",
          content:
            "乗り継ぎの待ち時間が長いのですね。待ち時間が短くなると、使い方は変わりそうですか？",
        },
        {
          role: "user",
          content:
            "電車の時刻に合わせてバスが着くようにしてくれれば、もっと乗ると思います。",
        },
      ],
      expectedPoints: [
        {
          type: "problem",
          gist: "バスと電車の接続が悪く、駅での乗り継ぎの待ち時間が長い",
        },
        {
          type: "solution",
          gist: "電車の時刻に合わせてバスのダイヤを組む",
        },
      ],
    },
  ],
  importedItems: [
    {
      id: "import-01",
      sourceType: "tweet",
      content:
        "みどり野市のオンデマンドバス、予約が電話だけで平日の9時〜17時しか受け付けてない。仕事中に電話できないから結局使えない。アプリかLINEで予約させてほしい。",
      expectedPoints: [
        {
          type: "problem",
          gist: "オンデマンドバスの予約が平日日中の電話だけで、働いている人が使えない",
        },
        {
          type: "solution",
          gist: "アプリやLINEで、時間を問わず予約できるようにする",
        },
      ],
    },
    {
      id: "import-02",
      sourceType: "tweet",
      content:
        "雪の朝、バス停で40分待ったけど来なかった。運休してたらしい。どこにも出てなかった。",
      expectedPoints: [
        {
          type: "problem",
          gist: "雪の日の運休の情報が利用者に届かず、バス停で待ち続けることになる",
        },
      ],
    },
    {
      id: "import-03",
      sourceType: "tweet",
      content: "今日のみどり野市循環バス、窓から見える桜並木がきれいだった。",
      expectedPoints: [],
    },
    {
      id: "import-04",
      sourceType: "other_import",
      content:
        "【意見募集への回答】路線バスへの市の補助金が毎年増えていると広報で読みました。利用者が減っているのに、このまま税金で支え続けられるのか心配です。利用の少ない路線は、乗り合いタクシーに切り替えて費用を抑えるべきではないでしょうか。",
      expectedPoints: [
        {
          type: "problem",
          gist: "路線バスへの市の補助金が増え続け、財政負担が心配される",
        },
        {
          type: "solution",
          gist: "利用の少ない路線を乗り合いタクシーに切り替えて費用を抑える",
        },
      ],
    },
    {
      id: "import-05",
      sourceType: "tweet",
      content:
        "ベビーカーで朝のバスに乗ろうとしたら、混んでて乗れなかった。次の便は1時間後。",
      expectedPoints: [
        {
          type: "problem",
          gist: "朝のバスが混んでいてベビーカーで乗れず、次の便まで長く待つ",
        },
      ],
    },
    {
      id: "import-06",
      sourceType: "other_import",
      content:
        "【意見募集への回答】私は外国から来て、みどり野市に住んでいます。バス停の案内が日本語だけなので、どのバスに乗ればよいか分かりません。英語か、やさしい日本語の案内がほしいです。",
      expectedPoints: [
        {
          type: "problem",
          gist: "バス停の案内が日本語だけで、外国人住民が乗るバスを判断できない",
        },
        {
          type: "solution",
          gist: "英語ややさしい日本語の案内を用意する",
        },
      ],
    },
    {
      id: "import-07",
      sourceType: "tweet",
      content:
        "夜9時過ぎると駅前にタクシーが1台もいない。バスはとっくに終わってるし、歩いて40分かけて帰った。",
      expectedPoints: [
        {
          type: "problem",
          gist: "夜はバスが終わっており、タクシーもつかまらないため帰宅手段がない",
        },
      ],
    },
    {
      id: "import-08",
      sourceType: "other_import",
      content:
        "【意見募集への回答】中学校のスクールバスに、地域の人も乗れるようにしてはどうでしょうか。同じ道を走っているのに、別々に走らせるのはもったいないと思います。",
      expectedPoints: [
        {
          type: "solution",
          gist: "スクールバスに地域住民も乗れるようにする（混乗）",
        },
      ],
    },
    {
      id: "import-09",
      sourceType: "tweet",
      content: "みどり野市のバス、4月から時刻表が変わるらしい。",
      expectedPoints: [],
    },
    {
      id: "import-10",
      sourceType: "other_import",
      content:
        "【意見募集への回答】市内の病院と大型商業施設が、それぞれ別々に送迎バスを走らせています。行き先が重なっているので、共同で運行すれば本数を増やせるのではないでしょうか。",
      expectedPoints: [
        {
          type: "solution",
          gist: "病院と商業施設の送迎バスを共同で運行し、本数を増やす",
        },
      ],
    },
    {
      id: "import-11",
      sourceType: "tweet",
      content:
        "バス代、子ども2人連れて駅まで往復すると1200円超える。車のほうが安いから、結局バスに乗らなくなる。",
      expectedPoints: [
        {
          type: "problem",
          gist: "家族で乗るとバスの運賃が高く、車を使うほうが安い",
        },
      ],
    },
    {
      id: "import-12",
      sourceType: "other_import",
      content:
        "【意見募集への回答】運転手さんが足りないと聞きました。市が大型二種免許の取得を支援して、地元の若い人を運転手として育ててはどうでしょう。",
      expectedPoints: [
        {
          type: "problem",
          gist: "バスの運転手が足りない",
        },
        {
          type: "solution",
          gist: "市が大型二種免許の取得を支援し、地元の若い人を運転手に育てる",
        },
      ],
    },
  ],
  statements: [
    {
      id: "p-01",
      type: "problem",
      statement:
        "通院に使っていた路線が廃止された地域の高齢者は、一人で病院へ通えなくなっている。家族が仕事を休んで送迎している経験が語られた。",
    },
    {
      id: "p-02",
      type: "problem",
      statement:
        "バス事業者は運転手が足りず、休日出勤が常態化している。人手不足を理由に減便が続いているという声が寄せられた。",
    },
    {
      id: "p-03",
      type: "problem",
      statement:
        "部活動のある高校生は、最終バスが部活の終了より早いため、帰りのバスに乗れない。保護者が毎日駅まで迎えに行っている経験が語られた。",
    },
    {
      id: "p-04",
      type: "problem",
      statement:
        "運転免許の返納を考えている高齢者は、返納すると買い物や通院の手段がなくなるため、返納をためらっている。バスが1日3本しかないという事情が語られた。",
    },
    {
      id: "p-05",
      type: "problem",
      statement:
        "坂の多い地区に住む高齢者は、バス停まで歩くことが難しくなっている。バス停まで坂道を15分歩く必要があるという経験が語られた。",
    },
    {
      id: "p-06",
      type: "problem",
      statement:
        "バスの利用者は、ネットの時刻表が改正前のまま更新されていないため、運行していない便を待ってしまう。古い時刻表を見てバス停に行き、乗れなかった経験が語られた。",
    },
    {
      id: "p-07",
      type: "problem",
      statement:
        "子ども連れの家族は、バスの運賃が車の費用より高くなるため、バスを使わなくなっている。子ども2人と往復すると1200円を超えるという声が寄せられた。",
    },
    {
      id: "p-08",
      type: "problem",
      statement:
        "電車に乗り継ぐ利用者は、バスと電車の接続が悪いため、駅で長く待たされている。乗り継ぎのたびに30分ほど待つという経験が語られた。",
    },
    {
      id: "p-09",
      type: "problem",
      statement:
        "働いている人は、オンデマンドバスの予約が平日日中の電話に限られているため、使いたくても予約できない。仕事中に電話できないという声が寄せられた。",
    },
    {
      id: "p-10",
      type: "problem",
      statement:
        "車いすの利用者は、段差のある古い車両に乗れず、どの便がノンステップバスかも事前に分からない。来る車両によって乗れたり乗れなかったりする経験が語られた。",
    },
    {
      id: "p-11",
      type: "problem",
      statement:
        "みどり野市は、利用者が減る中で路線バスへの補助金が毎年増えており、財政負担が重くなっている。このまま税金で支え続けられるのかという懸念が寄せられた。",
    },
    {
      id: "p-12",
      type: "problem",
      statement:
        "地区で送迎を担う住民は、担い手の高齢化と事故時の保険への不安から、活動を続けられなくなりつつある。運転手が60代、70代だという事情が語られた。",
    },
    {
      id: "p-13",
      type: "problem",
      statement:
        "雪の日にバスを待つ利用者は、運休の情報が届かないため、来ないバスを待ち続けてしまう。バス停で40分待った経験が寄せられた。",
    },
    {
      id: "p-14",
      type: "problem",
      statement:
        "乳幼児を連れた親は、朝のバスが混んでいるとベビーカーで乗れず、1時間後の次の便まで待つことになる。乗車を諦めた経験が寄せられた。",
    },
    {
      id: "p-15",
      type: "problem",
      statement:
        "夜に駅へ着いた住民は、バスが終わっているうえ、運転手の不足でタクシーの台数も減っているため、帰宅の手段がない。駅から40分歩いて帰った経験が寄せられた。",
    },
    {
      id: "p-16",
      type: "problem",
      statement:
        "外国人住民は、バス停の案内が日本語だけのため、どのバスに乗ればよいか判断できない。英語ややさしい日本語の案内を求める声が寄せられた。",
    },
    {
      id: "p-17",
      type: "problem",
      statement:
        "駅前の市営駐輪場を使う通勤者は、利用料金が値上げされたため、出費が増えている。月極めの料金が上がったという声が寄せられた。",
    },
    {
      id: "s-01",
      type: "solution",
      statement:
        "自宅の前まで迎えに来る乗り合いタクシーを郊外の地区に導入し、バス停まで歩けない人も移動できるようにする。通院の足がなくなった地区への提案として出された。",
    },
    {
      id: "s-02",
      type: "solution",
      statement:
        "中学校のスクールバスに地域住民も乗れるようにし、同じ道を走る車両を有効に使う。別々に運行するのはもったいないという理由で提案された。",
    },
    {
      id: "s-03",
      type: "solution",
      statement:
        "オンデマンドバスをアプリやLINEで時間を問わず予約できるようにし、働いている人も使えるようにする。電話予約に限られている不便への提案として出された。",
    },
    {
      id: "s-04",
      type: "solution",
      statement:
        "運転免許を返納した人向けに、運賃を割り引く定期券を設け、返納後の移動の費用を抑える。返納をためらう高齢者の声から提案された。",
    },
    {
      id: "s-05",
      type: "solution",
      statement:
        "市や事業者が大型二種免許の取得費用を負担し、運転手の給料を引き上げて、若い人が運転手になりやすくする。運転手不足への対策として提案された。",
    },
    {
      id: "s-06",
      type: "solution",
      statement:
        "バスの現在地と、遅れ・運休の情報をスマホで確かめられるようにし、来ないバスを待つことをなくす。古い時刻表や雪の日の運休で困った経験から提案された。",
    },
    {
      id: "s-07",
      type: "solution",
      statement:
        "電車の発着時刻に合わせてバスのダイヤを組み、駅での乗り継ぎの待ち時間を短くする。乗り継ぎで30分待つ不便への提案として出された。",
    },
    {
      id: "s-08",
      type: "solution",
      statement:
        "住民どうしの送迎活動に、市が保険料を負担し車両を貸し出して、担い手を集めやすくする。担い手の高齢化に悩む地区の声から提案された。",
    },
    {
      id: "s-09",
      type: "solution",
      statement:
        "病院と大型商業施設が別々に走らせている送迎バスを共同で運行し、本数を増やす。行き先が重なっているという理由で提案された。",
    },
    {
      id: "s-10",
      type: "solution",
      statement:
        "バス停と時刻表に、英語とやさしい日本語の案内を加え、外国人住民も乗るバスを判断できるようにする。日本語だけの案内で困っている声から提案された。",
    },
    {
      id: "s-11",
      type: "solution",
      statement:
        "車両の更新に合わせてノンステップバスを増やし、時刻表にノンステップの便を明示する。車いすの利用者が乗れる便を事前に知れるようにする提案として出された。",
    },
    {
      id: "s-12",
      type: "solution",
      statement:
        "公民館の開館時間を夜21時まで延ばし、仕事帰りでもサークル活動に参加できるようにする。平日の夜に集まる場所がないという理由で提案された。",
    },
    {
      id: "s-13",
      type: "solution",
      statement:
        "部活動の終了後に間に合う19時台の便を設け、高校生が自分でバスで帰れるようにする。保護者の毎日の送迎の負担への提案として出された。",
    },
  ],
  questions: [
    {
      id: "q-01",
      questionText:
        "車を運転できない高齢者が、通院や買い物にバスだけでは行けなくなっている今、免許がなくても日々の用事に出かけられるようにするには、どうすればよいだろうか？",
      tagLine: "免許がなくても出かけられる暮らし",
      tags: ["高齢者", "通院", "買い物"],
    },
    {
      id: "q-02",
      questionText:
        "子どもの通学や子育て中の外出で、家族が送迎の負担を抱えている今、子どもや子育て世帯が自分たちでバスを使って移動できるようにするには、どうすればよいだろうか？",
      tagLine: "子どもと子育て世帯の移動",
      tags: ["通学", "子育て"],
    },
    {
      id: "q-03",
      questionText:
        "運転手が足りず、市の補助金も増え続けている今、地域の移動を支える担い手とお金を、これからも確保し続けるには、どうすればよいだろうか？",
      tagLine: "担い手と財源を持続させる",
      tags: ["担い手", "財源"],
    },
    {
      id: "q-04",
      questionText:
        "時刻表や運行情報が分かりにくく、車いすの人や外国人住民が使いにくいバスになっている今、どの住民にとっても迷わず使えるバスにするには、どうすればよいだろうか？",
      tagLine: "誰でも迷わず使えるバス",
      tags: ["情報", "バリアフリー"],
    },
  ],
  goldLinks: [
    // q-01: 免許がなくても出かけられる暮らし
    { questionId: "q-01", statementId: "p-01", linkType: "prompts_question" },
    { questionId: "q-01", statementId: "p-04", linkType: "prompts_question" },
    { questionId: "q-01", statementId: "p-05", linkType: "prompts_question" },
    { questionId: "q-01", statementId: "p-12", linkType: "prompts_question" },
    { questionId: "q-01", statementId: "s-01", linkType: "answers_question" },
    { questionId: "q-01", statementId: "s-04", linkType: "answers_question" },
    { questionId: "q-01", statementId: "s-08", linkType: "answers_question" },
    { questionId: "q-01", statementId: "s-09", linkType: "answers_question" },
    // q-02: 子どもと子育て世帯の移動
    { questionId: "q-02", statementId: "p-03", linkType: "prompts_question" },
    { questionId: "q-02", statementId: "p-07", linkType: "prompts_question" },
    { questionId: "q-02", statementId: "p-14", linkType: "prompts_question" },
    { questionId: "q-02", statementId: "s-02", linkType: "answers_question" },
    { questionId: "q-02", statementId: "s-13", linkType: "answers_question" },
    // q-03: 担い手と財源を持続させる
    { questionId: "q-03", statementId: "p-02", linkType: "prompts_question" },
    { questionId: "q-03", statementId: "p-11", linkType: "prompts_question" },
    { questionId: "q-03", statementId: "p-12", linkType: "prompts_question" },
    { questionId: "q-03", statementId: "p-15", linkType: "prompts_question" },
    { questionId: "q-03", statementId: "s-02", linkType: "answers_question" },
    { questionId: "q-03", statementId: "s-05", linkType: "answers_question" },
    { questionId: "q-03", statementId: "s-08", linkType: "answers_question" },
    { questionId: "q-03", statementId: "s-09", linkType: "answers_question" },
    // q-04: 誰でも迷わず使えるバス
    { questionId: "q-04", statementId: "p-06", linkType: "prompts_question" },
    { questionId: "q-04", statementId: "p-08", linkType: "prompts_question" },
    { questionId: "q-04", statementId: "p-09", linkType: "prompts_question" },
    { questionId: "q-04", statementId: "p-10", linkType: "prompts_question" },
    { questionId: "q-04", statementId: "p-13", linkType: "prompts_question" },
    { questionId: "q-04", statementId: "p-16", linkType: "prompts_question" },
    { questionId: "q-04", statementId: "s-03", linkType: "answers_question" },
    { questionId: "q-04", statementId: "s-06", linkType: "answers_question" },
    { questionId: "q-04", statementId: "s-07", linkType: "answers_question" },
    { questionId: "q-04", statementId: "s-10", linkType: "answers_question" },
    { questionId: "q-04", statementId: "s-11", linkType: "answers_question" },
  ],
};
