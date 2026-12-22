// 메뉴 막대, 도구 상자, 명령 팔레트, 단축키 안내가 함께 쓰는 명령 목록(로드맵 편집기 정책안 20.7:
// 도움말 글은 명령 목록에서 만들어 화면과 어긋나지 않게 합니다).

export interface Command {
  readonly id: string;
  readonly label: string;
  /** 명령 팔레트·단축키 안내의 갈래 */
  readonly group: string;
  /** 단축키 표기(keys.ts) */
  readonly keys?: string;
  /** 'canvas'면 캔버스·도구 상자에 포커스가 있을 때만 단축키가 동작(WCAG 2.1.4) */
  readonly keyScope?: 'global' | 'canvas';
  readonly description?: string;
  /** 값이 있으면 쓸 수 없는 명령이고, 그 까닭 */
  readonly disabledReason?: string | null;
  /** 켜고 끄는 명령이면 지금 상태 */
  readonly checked?: boolean;
  /** 여럿 가운데 하나를 고르는 명령(보기 모드 등) */
  readonly radio?: boolean;
  readonly run: () => void;
}

export type MenuEntry = { readonly type: 'command'; readonly id: string } | { readonly type: 'separator' } | { readonly type: 'label'; readonly text: string };

export interface MenuDef {
  readonly id: string;
  readonly label: string;
  readonly entries: readonly MenuEntry[];
}

export function cmd(id: string): MenuEntry {
  return { type: 'command', id };
}

export const SEPARATOR: MenuEntry = { type: 'separator' };

export function menuLabel(text: string): MenuEntry {
  return { type: 'label', text };
}

export function isEnabled(command: Command): boolean {
  return !command.disabledReason;
}
