import { getTips } from './index.ts';
import { browserStorage, TipRotation } from './rotation.ts';

let rotation: TipRotation | null | undefined;

/** 이 탭에서 함께 쓰는 토막상식 차례. 토막상식 묶음이 틀렸으면 null */
export function tipRotation(): TipRotation | null {
  if (rotation === undefined) {
    const tips = getTips();
    rotation = tips
      ? new TipRotation(
          tips.tips.map((tip) => tip.id),
          browserStorage(),
        )
      : null;
  }
  return rotation;
}
