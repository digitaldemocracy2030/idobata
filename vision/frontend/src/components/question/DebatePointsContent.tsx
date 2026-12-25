import type { ReactNode } from "react";

interface DebateAxis {
  title: string;
  options?: {
    label: string;
    description: string;
  }[];
}

interface DebateData {
  axes?: DebateAxis[];
  agreementPoints?: string[];
  disagreementPoints?: string[];
}

interface DebatePointsContentProps {
  debateData: DebateData | null | undefined;
}

/** 論点まとめの節（見出しと中身） */
const Section = ({
  title,
  children,
}: { title: string; children: ReactNode }) => (
  <div>
    <div className="border-b border-gray-300 pb-2 mb-4">
      <h4 className="text-2xl font-bold text-gray-800">{title}</h4>
    </div>
    {children}
  </div>
);

/** 合意点・対立点の箇条書き */
const PointList = ({ points }: { points: string[] }) => (
  <div className="pl-6 space-y-2">
    {points.map((point) => (
      <p key={point} className="text-gray-800 leading-8">
        • {point}
      </p>
    ))}
  </div>
);

const DebatePointsContent = ({ debateData }: DebatePointsContentProps) => {
  if (!debateData) {
    return (
      <div className="text-gray-500 text-center py-8">
        論点データを読み込み中...
      </div>
    );
  }

  const { axes, agreementPoints, disagreementPoints } = debateData;

  return (
    <div className="space-y-12">
      {agreementPoints && agreementPoints.length > 0 && (
        <Section title="合意点">
          <PointList points={agreementPoints} />
        </Section>
      )}

      {axes && axes.length > 0 && (
        <Section title="主要な論点と対立軸">
          <div className="space-y-6">
            {axes.map((axis) => (
              <div key={axis.title}>
                <h5 className="text-xl font-bold text-gray-800 mb-2">
                  {axis.title}
                </h5>
                <div className="pl-6 space-y-4">
                  {axis.options?.map((option) => (
                    <div key={option.label}>
                      <h6 className="font-bold text-gray-800 mb-1">
                        {option.label}
                      </h6>
                      <p className="text-gray-800 leading-8">
                        {option.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* 対立軸に入らなかった対立点。以前に作られたまとめでは、対立軸と同じ内容が入っていることがある（issue #221） */}
      {disagreementPoints && disagreementPoints.length > 0 && (
        <Section title="そのほかの対立点">
          <PointList points={disagreementPoints} />
        </Section>
      )}
    </div>
  );
};

export default DebatePointsContent;
