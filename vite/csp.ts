import type { Plugin } from 'vite';

/**
 * 편집기 웹앱의 콘텐츠 보안 정책(CSP)입니다(데이터베이스 편집기 정책 12.11).
 *
 * - 네트워크로 나가는 곳은 자기 주소, GitHub API, raw 주소뿐입니다.
 * - 인라인 스크립트와 인라인 스타일을 받지 않고, 다른 틀(iframe)과 양식 보내기를 막습니다.
 * - GitHub Pages는 응답 헤더를 바꿀 수 없어 `<meta>`로 넣습니다.
 *   그래서 `frame-ancestors`(다른 사이트가 편집기를 틀 안에 넣는 것 막기)는 걸 수 없습니다.
 * - 미리보기 틀(정책 V-10)을 만드는 4단계에서 `frame-src`를 다시 정합니다.
 */
export const GITHUB_API_ORIGIN = 'https://api.github.com';
export const GITHUB_RAW_ORIGIN = 'https://raw.githubusercontent.com';

export const CSP_DIRECTIVES: Readonly<Record<string, readonly string[]>> = {
  'default-src': ["'none'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'", GITHUB_API_ORIGIN, GITHUB_RAW_ORIGIN],
  'manifest-src': ["'self'"],
  'worker-src': ["'self'"],
  'frame-src': ["'none'"],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
};

export function buildCsp(directives: Readonly<Record<string, readonly string[]>> = CSP_DIRECTIVES): string {
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}

export function cspMetaTag(): string {
  const content = buildCsp().replace(/'/g, '&#39;');
  return `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
}

/**
 * 빌드한 index.html의 `<meta charset>` 바로 뒤(다른 자원보다 앞)에 CSP `<meta>`를 넣습니다.
 * 개발 서버에는 넣지 않습니다(빠른 새로고침이 인라인 스크립트를 씀).
 */
export function cspPlugin(): Plugin {
  return {
    name: 'dsl-editor-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const charset = /<meta charset="UTF-8"\s*\/?>/i;
        if (!charset.test(html)) throw new Error('index.html에 <meta charset="UTF-8">가 없어 CSP를 넣을 자리를 찾지 못했습니다.');
        return html.replace(charset, (tag) => `${tag}\n    ${cspMetaTag()}`);
      },
    },
  };
}
