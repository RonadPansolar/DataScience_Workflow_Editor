// 빠른 미리보기 틀(데이터베이스 편집기 정책 V-3~V-10).
//
// - 틀은 sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"인 srcdoc iframe입니다.
//   allow-same-origin이 없어 틀은 편집기와 다른 불투명 출처가 되고, 편집기의 저장소(IndexedDB)·DOM·쿠키에 닿지 못합니다(V-10).
// - srcdoc 문서는 편집기의 CSP를 물려받습니다. 아래 FRAME_SCRIPT와 FRAME_STYLE만 해시로 허용되고(vite/csp.ts),
//   페이지 글에 들어 있는 스크립트·이벤트 속성·바깥 자원은 막힙니다. 그래서 둘은 바뀌지 않는 글자여야 합니다(${} 없음).
// - 내용은 postMessage로 받습니다. 틀은 부모가 보낸 메시지만 받고, 링크 누름·두 번 누름·보이는 줄을 부모에게 알립니다.

export const FRAME_STYLE = `
:root { color-scheme: light; --fg: #0a0a0a; --muted: #5c5c66; --bg: #ffffff; --card: #f7f7f8; --line: #e4e4e7; --accent: #2563eb; --code: #f4f4f5;
  --info: #2563eb; --warn: #d97706; --error: #dc2626; --success: #16a34a; --idea: #7c3aed; }
html.dark { color-scheme: dark; --fg: #ededed; --muted: #a1a1aa; --bg: #0b0b0d; --card: #151518; --line: #2a2a30; --accent: #60a5fa; --code: #18181b;
  --info: #60a5fa; --warn: #fbbf24; --error: #f87171; --success: #4ade80; --idea: #a78bfa; }
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--fg); }
body { font: 16px/1.75 system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif; word-break: keep-all; overflow-wrap: anywhere; }
.pv { max-width: 760px; margin: 0 auto; padding: 24px 20px 64px; transition: opacity .15s; }
body.is-stale .pv { opacity: .45; }
.pv-head h1 { font-size: 1.9rem; line-height: 1.3; margin: 0 0 .4rem; }
.pv-desc { color: var(--muted); margin: 0 0 .6rem; font-size: 1.05rem; }
.pv-badges { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 .6rem; }
.pv-badge, .pv-tag { font-size: .78rem; border: 1px solid var(--line); border-radius: 999px; padding: 0 .55rem; color: var(--muted); }
.pv-markers { display: flex; flex-direction: column; gap: 2px; margin: 0 0 1.4rem; padding: .5rem .75rem; border: 1px dashed var(--line); border-radius: 8px; font-size: .8rem; color: var(--muted); }
h2 { font-size: 1.45rem; margin: 2rem 0 .75rem; padding-bottom: .3rem; border-bottom: 1px solid var(--line); }
h3 { font-size: 1.2rem; margin: 1.6rem 0 .6rem; }
h4, h5, h6 { font-size: 1rem; margin: 1.2rem 0 .5rem; }
p { margin: .8rem 0; }
a { color: var(--accent); text-decoration: underline; text-underline-offset: 2px; }
a.pv-wiki.is-missing { color: var(--error); text-decoration-style: dashed; }
code { font: .9em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--code); border-radius: 4px; padding: .1em .3em; }
pre { margin: 0; overflow-x: auto; }
pre code { display: block; padding: .9rem 1rem; background: none; }
figure.pv-code { margin: 1rem 0; border: 1px solid var(--line); border-radius: 10px; background: var(--code); overflow: hidden; }
figure.pv-code figcaption { font-size: .78rem; color: var(--muted); padding: .35rem 1rem; border-bottom: 1px solid var(--line); }
blockquote { margin: 1rem 0; padding: .2rem 1rem; border-left: 3px solid var(--line); color: var(--muted); }
table { border-collapse: collapse; width: 100%; margin: 1rem 0; font-size: .92rem; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--line); padding: .4rem .6rem; text-align: left; vertical-align: top; }
th { background: var(--card); }
img.pv-img { max-width: 100%; height: auto; border-radius: 8px; }
hr { border: 0; border-top: 1px solid var(--line); margin: 2rem 0; }
mark { background: #fde68a; color: inherit; border-radius: 3px; padding: 0 .15em; }
html.dark mark { background: #854d0e; }
ul, ol { padding-left: 1.5rem; }
li > p { margin: .3rem 0; }
input[type=checkbox] { margin-right: .4rem; }
.pv-callout { margin: 1rem 0; padding: .7rem 1rem; border: 1px solid var(--line); border-left: 4px solid var(--info); border-radius: 10px; background: var(--card); }
.pv-callout > :first-child { margin-top: 0; }
.pv-callout > :last-child { margin-bottom: 0; }
.pv-callout-title { font-weight: 600; margin: 0 0 .3rem; }
.pv-callout-warn, .pv-callout-warning { border-left-color: var(--warn); }
.pv-callout-error { border-left-color: var(--error); }
.pv-callout-success { border-left-color: var(--success); }
.pv-callout-idea { border-left-color: var(--idea); }
details { margin: 1rem 0; border: 1px solid var(--line); border-radius: 10px; padding: .5rem 1rem; }
summary { cursor: pointer; font-weight: 600; }
.pv-tabs { margin: 1rem 0; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
.pv-tab { padding: 0 1rem .5rem; border-top: 1px solid var(--line); }
.pv-tab:first-child { border-top: 0; }
.pv-tab-label { font-size: .8rem; font-weight: 600; color: var(--muted); margin: .5rem 0 0; }
.pv-steps { list-style: none; counter-reset: step; padding-left: 0; }
.pv-step { counter-increment: step; position: relative; padding-left: 2.4rem; margin: 1rem 0; }
.pv-step::before { content: counter(step); position: absolute; left: 0; top: .2rem; width: 1.7rem; height: 1.7rem; border-radius: 999px; background: var(--card); border: 1px solid var(--line); text-align: center; line-height: 1.6rem; font-size: .85rem; }
.pv-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; margin: 1rem 0; }
.pv-card { display: flex; flex-direction: column; gap: 4px; padding: .8rem 1rem; border: 1px solid var(--line); border-radius: 10px; background: var(--card); color: var(--fg); text-decoration: none; }
.pv-card span { color: var(--muted); font-size: .9rem; }
.pv-block { border-radius: 6px; }
.pv-block:target { outline: 2px solid var(--accent); outline-offset: 4px; }
.pv-embed { margin: 1rem 0; padding: .2rem 1rem; border-left: 3px solid var(--accent); background: var(--card); border-radius: 0 10px 10px 0; }
.pv-embed-head { font-size: .8rem; margin: .5rem 0 0; }
.pv-marker { display: block; margin: 1rem 0; padding: .55rem .8rem; border: 1px dashed var(--line); border-radius: 8px; font-size: .85rem; color: var(--muted); background: var(--card); }
span.pv-marker { display: inline; margin: 0; padding: .05rem .4rem; }
.pv-missing { color: var(--error); }
.pv-math { overflow-x: auto; margin: 1rem 0; text-align: center; }
.pv-footnote { font-size: .88rem; color: var(--muted); margin: .3rem 0; }
.pv-chunk.is-flash { animation: pv-flash 1.2s ease-out; }
@keyframes pv-flash { from { background: rgba(250, 204, 21, .35); } to { background: transparent; } }
@media (prefers-reduced-motion: reduce) { .pv { transition: none; } .pv-chunk.is-flash { animation: none; outline: 2px solid var(--accent); } }
`;

export const FRAME_SCRIPT = `
(function () {
  var root = document.getElementById('pv-root');
  var quietUntil = 0;
  function post(message) { window.parent.postMessage(message, '*'); }
  function chunkFor(line) {
    var best = null;
    var chunks = root.querySelectorAll('[data-src]');
    for (var i = 0; i < chunks.length; i++) {
      var at = Number(chunks[i].getAttribute('data-src'));
      if (at <= line) best = chunks[i]; else break;
    }
    return best || chunks[0] || null;
  }
  // scrollIntoView는 틀 밖(편집기 화면)의 스크롤까지 움직이므로, 틀 안의 스크롤만 옮깁니다.
  function scrollInside(target, center) {
    var rect = target.getBoundingClientRect();
    var top = rect.top + window.scrollY - (center ? Math.max(0, (window.innerHeight - rect.height) / 2) : 8);
    window.scrollTo(0, Math.max(0, top));
  }
  function scrollToLine(line, flash) {
    var target = chunkFor(line);
    if (!target) return;
    quietUntil = Date.now() + 400;
    scrollInside(target, flash);
    if (flash) {
      target.classList.remove('is-flash');
      void target.offsetWidth;
      target.classList.add('is-flash');
    }
  }
  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'render') {
      var keep = window.scrollY;
      root.innerHTML = String(message.html);
      document.documentElement.className = message.dark ? 'dark' : '';
      document.body.classList.toggle('is-stale', false);
      quietUntil = Date.now() + 400;
      if (typeof message.line === 'number') scrollToLine(message.line, false); else window.scrollTo(0, keep);
      post({ type: 'rendered' });
      reportSize();
    } else if (message.type === 'stale') {
      document.body.classList.toggle('is-stale', Boolean(message.stale));
    } else if (message.type === 'theme') {
      document.documentElement.className = message.dark ? 'dark' : '';
    } else if (message.type === 'scroll' && typeof message.line === 'number') {
      scrollToLine(message.line, Boolean(message.flash));
    } else if (message.type === 'locate' && typeof message.line === 'number') {
      var found = chunkFor(message.line);
      if (found) {
        found.classList.remove('is-flash');
        void found.offsetWidth;
        found.classList.add('is-flash');
        post({ type: 'offset', top: found.getBoundingClientRect().top + window.scrollY });
      }
    }
  });
  var lastHeight = 0;
  function reportSize() {
    var height = Math.ceil(document.documentElement.scrollHeight);
    if (height !== lastHeight) {
      lastHeight = height;
      post({ type: 'size', height: height });
    }
  }
  if (window.ResizeObserver) new ResizeObserver(reportSize).observe(document.body);
  window.addEventListener('load', reportSize);
  document.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('a') : null;
    if (!link) return;
    var href = link.getAttribute('href') || '';
    if (link.hasAttribute('data-wiki')) {
      event.preventDefault();
      post({ type: 'open', id: link.getAttribute('data-wiki'), anchor: link.getAttribute('data-anchor'), missing: link.getAttribute('data-missing') === '1', newTab: event.ctrlKey || event.metaKey });
      return;
    }
    if (link.hasAttribute('data-site')) {
      event.preventDefault();
      post({ type: 'open-url', url: link.getAttribute('data-site') });
      return;
    }
    if (href.charAt(0) === '#') {
      event.preventDefault();
      var id = decodeURIComponent(href.slice(1));
      var target = document.getElementById(id);
      if (target) scrollInside(target, false);
      return;
    }
    if (link.getAttribute('target') === '_blank') return;
    event.preventDefault();
  });
  document.addEventListener('dblclick', function (event) {
    var chunk = event.target && event.target.closest ? event.target.closest('[data-src]') : null;
    if (chunk) post({ type: 'jump', line: Number(chunk.getAttribute('data-src')) });
  });
  var waiting = false;
  window.addEventListener('scroll', function () {
    if (waiting || Date.now() < quietUntil) return;
    waiting = true;
    window.requestAnimationFrame(function () {
      waiting = false;
      var chunks = root.querySelectorAll('[data-src]');
      for (var i = 0; i < chunks.length; i++) {
        if (chunks[i].getBoundingClientRect().bottom > 8) { post({ type: 'visible', line: Number(chunks[i].getAttribute('data-src')) }); break; }
      }
    });
  }, { passive: true });
  post({ type: 'ready' });
})();
`;

/** 틀 문서(srcdoc). 내용은 언제나 같고, 그릴 것은 postMessage로 보냅니다. */
export function frameDocument(): string {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${FRAME_STYLE}</style></head><body><main id="pv-root" class="pv" aria-label="미리보기"></main><script>${FRAME_SCRIPT}</script></body></html>`;
}

/** 틀에 주는 sandbox. allow-same-origin을 넣지 않습니다(V-10). */
export const FRAME_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
