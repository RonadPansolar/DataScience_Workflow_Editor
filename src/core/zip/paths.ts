// zip 안의 이름이 안전한 상대 경로인지 봅니다(데이터베이스 편집기 정책 12.11).
// 저장소와 반영 zip은 Windows에서도 풀 수 있어야 하므로 Windows가 받지 않는 글자도 막습니다.

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const WINDOWS_UNSAFE = /[<>:"|?*]/;

/** 문제가 있으면 그 까닭을, 없으면 null을 돌려줍니다. 폴더 항목은 이름이 /로 끝납니다. */
export function zipPathProblem(name: string): string | null {
  if (name.length === 0) return '이름이 비어 있습니다';
  if (name.length > 1024) return '이름이 너무 깁니다';
  if (CONTROL.test(name)) return '제어 문자가 들어 있습니다';
  if (name.includes('\\')) return '역슬래시(\\)가 들어 있습니다';
  if (name.startsWith('/')) return '절대 경로입니다';
  if (/^[A-Za-z]:/.test(name)) return '드라이브 문자로 시작하는 절대 경로입니다';
  if (WINDOWS_UNSAFE.test(name)) return 'Windows에서 쓸 수 없는 글자(< > : " | ? *)가 들어 있습니다';
  const body = name.endsWith('/') ? name.slice(0, -1) : name;
  for (const segment of body.split('/')) {
    if (segment === '') return '빈 폴더 이름(//)이 있습니다';
    if (segment === '.' || segment === '..') return '상위 폴더를 가리키는 . 이나 .. 이 들어 있습니다';
    if (segment.endsWith(' ') || segment.endsWith('.')) return '공백이나 점으로 끝나는 이름이 있습니다';
  }
  return null;
}

/** 대소문자와 유니코드 정규형만 다른 두 이름은 같은 파일로 봅니다(Windows·macOS에서 겹침). */
export function collisionKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

export function isUnderRoots(path: string, roots: readonly string[]): boolean {
  return roots.some((root) => path.startsWith(root));
}
