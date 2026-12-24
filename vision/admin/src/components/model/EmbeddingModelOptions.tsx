/**
 * OpenRouter で使える埋め込みのモデルの選択肢（select 要素の中に置く）
 */
import React from "react";
import type { FC } from "react";
import { AVAILABLE_EMBEDDING_MODELS } from "../../constants/embeddingModels";

const EmbeddingModelOptions: FC = () => (
  <>
    {AVAILABLE_EMBEDDING_MODELS.map((group) => (
      <optgroup key={group.group} label={group.group}>
        {group.models.map((model) => (
          <option key={model.value} value={model.value}>
            {model.label}
          </option>
        ))}
      </optgroup>
    ))}
  </>
);

export default EmbeddingModelOptions;
