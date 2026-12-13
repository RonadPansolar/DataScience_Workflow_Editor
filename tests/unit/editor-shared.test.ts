import { describe, expect, it } from 'vitest';
import { parseRoute } from '../../src/app/router.ts';
import { choseong, formatKeys, fuzzyIncludes, IS_MAC, isTypingTarget, matchesKeys, parseKeys } from '../../src/editors/shared/keys.ts';
import { classifyLines } from '../../src/editors/db/NoteView.tsx';
import { nextZoom } from '../../src/editors/roadmap/tools.ts';

function key(init: Partial<KeyboardEvent> & { code: string }): KeyboardEvent {
  return { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 0, key: '', ...init } as KeyboardEvent;
}

describe('단축키', () => {
  it('글자 키는 code로 비교해 한글 자판에서도 맞습니다', () => {
    expect(matchesKeys(key({ code: 'KeyV', key: 'ㅍ' }), 'V')).toBe(true);
    expect(matchesKeys(key({ code: 'KeyV', key: 'ㅍ', shiftKey: true }), 'V')).toBe(false);
    expect(matchesKeys(key({ code: 'KeyL', shiftKey: true }), 'Shift+L')).toBe(true);
    expect(matchesKeys(key({ code: 'Slash', shiftKey: true }), '?')).toBe(true);
    expect(matchesKeys(key({ code: 'Digit0', altKey: true }), 'Alt+0')).toBe(true);
    expect(matchesKeys(key({ code: 'Numpad0', altKey: true }), 'Alt+0')).toBe(true);
  });

  it('Mod는 macOS에서 ⌘, 그 밖에서는 Ctrl입니다', () => {
    expect(parseKeys('Mod+Shift+/')).toMatchObject({ mod: true, shift: true, key: '/' });
    const mod = IS_MAC ? { metaKey: true } : { ctrlKey: true };
    expect(matchesKeys(key({ code: 'KeyP', ...mod }), 'Mod+P')).toBe(true);
    expect(matchesKeys(key({ code: 'KeyP' }), 'Mod+P')).toBe(false);
    expect(formatKeys('Mod+Alt+1')).toBe(IS_MAC ? '⌘⌥1' : 'Ctrl+Alt+1');
    expect(formatKeys('Escape')).toBe('Esc');
  });

  it('한글을 조합하는 동안의 키는 단축키가 아닙니다', () => {
    expect(matchesKeys(key({ code: 'KeyV', isComposing: true }), 'V')).toBe(false);
    expect(matchesKeys(key({ code: 'KeyV', keyCode: 229 }), 'V')).toBe(false);
  });

  it('초성으로 찾습니다', () => {
    expect(choseong('데이터 탐색')).toBe('ㄷㅇㅌ ㅌㅅ');
    expect(fuzzyIncludes('데이터 탐색하기', 'ㄷㅇㅌ')).toBe(true);
    expect(fuzzyIncludes('데이터 탐색하기', 'ㄷㅇㅌㅌㅅ')).toBe(true);
    expect(fuzzyIncludes('데이터 탐색하기', '탐색')).toBe(true);
    expect(fuzzyIncludes('데이터 탐색하기', 'ㅁ')).toBe(false);
  });

  it('입력란이 아닌 곳만 단축키를 받습니다', () => {
    expect(isTypingTarget(null)).toBe(false);
  });

  it('확대 단계는 20~175% 사이의 정해진 값입니다', () => {
    expect(nextZoom(1, 1)).toBe(1.25);
    expect(nextZoom(1, -1)).toBe(0.75);
    expect(nextZoom(0.38, 1)).toBe(0.5);
    expect(nextZoom(1.75, 1)).toBe(1.75);
    expect(nextZoom(0.2, -1)).toBe(0.2);
  });
});

describe('주소', () => {
  it('편집기 주소와 열 페이지를 읽습니다', () => {
    expect(parseRoute('/db')).toEqual({ name: 'db', open: null, edit: false });
    expect(parseRoute('/db?open=du-explore-data')).toEqual({ name: 'db', open: 'du-explore-data', edit: false });
    expect(parseRoute('/db?open=data-types&edit=1')).toEqual({ name: 'db', open: 'data-types', edit: true });
    expect(parseRoute('/roadmap/')).toEqual({ name: 'roadmap', focus: null });
    expect(parseRoute('/roadmap?focus=phase-du')).toEqual({ name: 'roadmap', focus: 'phase-du' });
    expect(parseRoute('/bundle')).toEqual({ name: 'bundle' });
    expect(parseRoute('/nope')).toEqual({ name: 'not-found', path: '/nope' });
  });
});

describe('노트 원문 줄 모양', () => {
  it('제목, 코드, 수식, 인용, 표, MDX 줄을 나눕니다', () => {
    const lines = classifyLines(['## 제목', '```py', '# 주석', '```', '$$', 'x', '$$', '> [!tip] 팁', '| a |', '<Prerequisites />', '- 목록', '', '글'].join('\n'), 5);
    expect(lines.map((line) => line.kind)).toEqual(['heading', 'fence', 'code', 'fence', 'math', 'math', 'math', 'callout', 'table', 'jsx', 'list', 'blank', 'text']);
    expect(lines[0]).toMatchObject({ no: 5, level: 2 });
  });
});
