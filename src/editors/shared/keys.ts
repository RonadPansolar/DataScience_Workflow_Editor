// 단축키 표기와 판별. 글자 키는 KeyboardEvent.code로 비교해 한글 자판에서도 동작합니다(토막상식 tip-045).
// 표기 예: "Mod+P"(Windows·Linux는 Ctrl, macOS는 ⌘), "Shift+L", "Alt+0", "V", "?", "Escape".

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

interface ParsedKeys {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

const CODE_OF: Record<string, string> = {
  '=': 'Equal',
  '-': 'Minus',
  '/': 'Slash',
  '?': 'Slash',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  Space: 'Space',
  Escape: 'Escape',
  Enter: 'Enter',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Tab: 'Tab',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
};

export function parseKeys(spec: string): ParsedKeys {
  const parts = spec.split('+');
  // "Mod++" 같은 표기는 쓰지 않고 "Mod+=" 를 씁니다.
  const key = parts.pop() ?? '';
  const set = new Set(parts);
  return { mod: set.has('Mod'), ctrl: set.has('Ctrl'), alt: set.has('Alt'), shift: set.has('Shift') || key === '?', key };
}

function codeFor(key: string): string {
  if (/^[A-Z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  if (/^F\d{1,2}$/.test(key)) return key;
  return CODE_OF[key] ?? key;
}

/** 이 키 입력이 단축키 표기와 같은지 봅니다. 한글 조합 중인 입력은 늘 아닙니다. */
export function matchesKeys(event: KeyboardEvent, spec: string): boolean {
  if (event.isComposing || event.keyCode === 229) return false;
  const want = parseKeys(spec);
  const modDown = IS_MAC ? event.metaKey : event.ctrlKey;
  const ctrlWanted = want.ctrl || (want.mod && !IS_MAC);
  const metaWanted = want.mod && IS_MAC;
  if (event.ctrlKey !== ctrlWanted || event.metaKey !== metaWanted || event.altKey !== want.alt || event.shiftKey !== want.shift) return false;
  if (want.mod && !modDown) return false;
  const code = codeFor(want.key);
  if (event.code === code) return true;
  // 숫자 패드
  if (/^Digit\d$/.test(code) && event.code === `Numpad${code.slice(5)}`) return true;
  return false;
}

const MAC_SYMBOL: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
const KEY_LABEL: Record<string, string> = {
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Delete: 'Delete',
  Space: 'Space',
};

/** 화면에 보일 단축키 글자(운영체제에 맞춤) */
export function formatKeys(spec: string): string {
  const parts = spec.split('+');
  const key = parts.pop() ?? '';
  const keyLabel = KEY_LABEL[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  if (IS_MAC) return parts.map((part) => MAC_SYMBOL[part] ?? part).join('') + keyLabel;
  return [...parts.map((part) => (part === 'Mod' ? 'Ctrl' : part)), keyLabel].join('+');
}

/** aria-keyshortcuts 값 */
export function ariaKeys(spec: string): string {
  const parts = spec.split('+');
  const key = parts.pop() ?? '';
  const mods = parts.map((part) => {
    if (part === 'Mod') return IS_MAC ? 'Meta' : 'Control';
    if (part === 'Ctrl') return 'Control';
    return part;
  });
  const name = key === 'Space' ? 'Space' : key.length === 1 ? key.toUpperCase() : key;
  return [...mods, name].join('+');
}

/** 글자 입력란에서는 단축키를 처리하지 않습니다. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  return false;
}

const CHOSEONG = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];

/** 한글 낱자의 초성만 뽑은 글자("데이터" → "ㄷㅇㅌ") */
export function choseong(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0) - 0xac00;
    out += code >= 0 && code < 11172 ? CHOSEONG[Math.floor(code / 588)] : ch;
  }
  return out;
}

const JUNGSEONG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const JONGSEONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
/** 겹받침·겹모음을 자판에서 치는 차례대로 풉니다(ㄺ → ㄹㄱ, ㅘ → ㅗㅏ). */
const SPLIT: Record<string, string> = {
  ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
  ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ',
};

/** 한 글자를 자판에서 치는 낱자 차례로 풉니다("퐇" → "ㅍㅗㅎ", "과" → "ㄱㅗㅏ"). 한글이 아니면 그대로 */
function keystrokes(ch: string): string {
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code >= 11172) return SPLIT[ch] ?? ch;
  const parts = [CHOSEONG[Math.floor(code / 588)]!, JUNGSEONG[Math.floor((code % 588) / 28)]!, JONGSEONG[code % 28]!];
  return parts.map((part) => SPLIT[part] ?? part).join('');
}

const isConsonant = (ch: string) => /^[ㄱ-ㅎ]$/.test(ch);

/**
 * 낱말 하나가 h의 i번째 글자부터 맞는지 봅니다.
 * - 글자가 같거나, 낱자 자음이 그 글자의 초성이면 맞습니다("ㅂㅍ" ↔ "배포").
 * - 마지막 글자는 한글 조합 중일 수 있어, 치는 낱자 차례가 앞머리로 맞으면 맞습니다
 *   ("배ㅍ"·"배포ㅎ"·"배퐇" ↔ "배포해", "타" ↔ "탐").
 */
function matchesAt(h: readonly string[], q: readonly string[], i: number): boolean {
  for (let j = 0; j < q.length; j += 1) {
    const c = h[i + j];
    const ch = q[j]!;
    if (c === undefined) return false;
    if (j === q.length - 1) {
      const stream = h
        .slice(i + j, i + j + 3)
        .map(keystrokes)
        .join('');
      return stream.startsWith(keystrokes(ch));
    }
    if (ch === c) continue;
    if (isConsonant(ch) && choseong(c) === ch) continue;
    return false;
  }
  return true;
}

function tokenIn(haystack: string, token: string): boolean {
  if (haystack.includes(token)) return true;
  // 띄어쓰기를 빼고, 하이픈·밑줄·괄호 같은 이음표도 빼고 한 번 더 봅니다("deployok" ↔ "deploy-ok").
  const bare = token.replace(/[-_]/g, '');
  const candidates: [string, string][] = [
    [haystack, token],
    [haystack.replace(/\s+/g, ''), token],
    [haystack.replace(/[\s\-_()[\]·.,:?!/]+/g, ''), bare],
  ];
  return candidates.some(([text, word]) => {
    if (!word) return false;
    const h = [...text];
    const q = [...word];
    for (let i = 0; i < h.length; i += 1) if (matchesAt(h, q, i)) return true;
    return false;
  });
}

/**
 * 찾기: 띄어 쓴 낱말마다 어디에든 있으면 맞습니다(차례와 상관없이, 대소문자 무시).
 * 낱말은 글자 그대로, 초성으로("ㄷㅇㅌ"), 한글 조합 중인 글자로("배ㅍ"), 하이픈을 빼고도("deployok") 찾습니다.
 */
export function fuzzyIncludes(haystack: string, query: string): boolean {
  const words = query.normalize('NFC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const h = haystack.normalize('NFC').toLowerCase();
  return words.every((word) => tokenIn(h, word));
}
