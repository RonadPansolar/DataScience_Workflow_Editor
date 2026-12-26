/**
 * 치는 동안 글을 다듬는 입력칸(id의 소문자, 공백 빼기 등)의 값을 돌려줍니다.
 * 다듬은 글을 React가 바꿔 끼우면 커서가 맨 뒤로 가므로, 여기서 먼저 바꾸고 커서를 있던 자리에 둡니다.
 * 한글을 조합하는 동안에는 칸을 건드리지 않습니다.
 */
export function tidyInput(input: HTMLInputElement, tidy: (text: string) => string): string {
  const raw = input.value;
  const next = tidy(raw);
  if (next !== raw) {
    const at = tidy(raw.slice(0, input.selectionStart ?? raw.length)).length;
    input.value = next;
    input.setSelectionRange(at, at);
  }
  return next;
}

/** id와 영문 이름 칸: 앞뒤 공백 없이 소문자로 */
export const tidyId = (text: string): string => text.trim().toLowerCase();
