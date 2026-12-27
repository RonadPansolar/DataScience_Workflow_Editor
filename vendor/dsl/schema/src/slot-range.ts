/** @dsl/schema/slot-range — 슬롯에서 고르는 개수. Zod를 쓰지 않는 화면 코드가 읽을 수 있게 따로 둡니다. */

/** min·max를 적지 않으면 1, 1입니다(7.1) */
export const slotRange = (slot: { readonly min?: number | undefined; readonly max?: number | undefined }) => ({ min: slot.min ?? 1, max: slot.max ?? 1 });
