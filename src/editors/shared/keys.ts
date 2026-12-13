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

/** 찾기: 글자 그대로, 또는 초성으로 맞는지 봅니다(대소문자 무시). */
export function fuzzyIncludes(haystack: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const h = haystack.toLowerCase();
  if (h.includes(q)) return true;
  if (/^[ㄱ-ㅎ\s]+$/.test(q)) return choseong(h).replace(/\s+/g, '').includes(q.replace(/\s+/g, ''));
  return false;
}
