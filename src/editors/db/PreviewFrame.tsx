import { useEffect, useMemo, useRef, useState } from 'react';
import { FRAME_SANDBOX, frameDocument } from '../../core/preview/frame.ts';

// 빠른 미리보기 틀(데이터베이스 편집기 정책 V-3~V-10). 격리된 srcdoc iframe에 그린 HTML을 보내고,
// 틀이 알리는 링크 누름(V-7), 두 번 누름(V-5 줄 찾아가기), 보이는 줄(따라 스크롤)을 받습니다.

export interface FrameMessage {
  readonly type: string;
  readonly id?: string | null;
  readonly anchor?: string | null;
  readonly missing?: boolean;
  readonly newTab?: boolean;
  readonly url?: string | null;
  readonly line?: number;
  readonly height?: number;
  readonly top?: number;
}

export interface PreviewFrameProps {
  readonly html: string | null;
  /** 차단 오류가 있어 마지막으로 그린 것을 흐리게 보입니다(V-4) */
  readonly stale: boolean;
  readonly dark: boolean;
  readonly width: 'desktop' | 'mobile';
  /** 따라 스크롤: 이 편집 원문 줄이 맨 위에 오게(nonce가 바뀔 때마다) */
  readonly follow?: { readonly line: number; readonly nonce: number; readonly flash?: boolean } | null;
  readonly title: string;
  readonly onOpen?: (id: string, anchor: string | null, missing: boolean, newTab: boolean) => void;
  readonly onOpenUrl?: (url: string) => void;
  readonly onJump?: (line: number) => void;
  readonly onVisible?: (line: number) => void;
  readonly testId?: string;
  /** 틀 높이를 내용에 맞춥니다(읽기 보기: 바깥 화면이 스크롤). 아니면 틀 안에서 스크롤합니다(나란히 보기) */
  readonly autoHeight?: boolean;
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  let node = element.parentElement;
  while (node) {
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return null;
}

export function PreviewFrame(props: PreviewFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const srcDoc = useMemo(() => frameDocument(), []);

  useEffect(() => {
    const onMessage = (event: MessageEvent<FrameMessage>) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = event.data;
      if (!message || typeof message !== 'object') return;
      const handlers = latest.current;
      if (message.type === 'ready') setReady(true);
      else if (message.type === 'open' && typeof message.id === 'string') handlers.onOpen?.(message.id, message.anchor ?? null, message.missing === true, message.newTab === true);
      else if (message.type === 'open-url' && typeof message.url === 'string') handlers.onOpenUrl?.(message.url);
      else if (message.type === 'jump' && typeof message.line === 'number') handlers.onJump?.(message.line);
      else if (message.type === 'visible' && typeof message.line === 'number') handlers.onVisible?.(message.line);
      else if (message.type === 'size' && typeof message.height === 'number' && handlers.autoHeight) setHeight(Math.min(Math.max(message.height, 200), 200_000));
      else if (message.type === 'offset' && typeof message.top === 'number' && frame.current) {
        const container = scrollParent(frame.current);
        if (container) container.scrollTop += frame.current.getBoundingClientRect().top - container.getBoundingClientRect().top + message.top - 40;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const post = (message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(message, '*');

  useEffect(() => {
    if (!ready || props.html === null) return;
    post({ type: 'render', html: props.html, dark: props.dark });
  }, [ready, props.html, props.dark]);

  useEffect(() => {
    if (ready) post({ type: 'stale', stale: props.stale });
  }, [ready, props.stale]);

  useEffect(() => {
    if (!ready || !props.follow) return;
    if (props.autoHeight) post({ type: 'locate', line: props.follow.line });
    else post({ type: 'scroll', line: props.follow.line, flash: props.follow.flash ?? false });
  }, [ready, props.follow, props.autoHeight]);

  return (
    <div className={`obs-preview-frame is-${props.width}${props.autoHeight ? ' is-auto' : ''}`}>
      <iframe
        ref={frame}
        title={props.title}
        sandbox={FRAME_SANDBOX}
        srcDoc={srcDoc}
        // 틀의 "ready" 알림이 부모의 message 듣기보다 먼저 오면 놓칠 수 있습니다(WebKit에서 srcdoc이 빨리 열릴 때).
        // load는 틀의 스크립트가 다 돈 뒤에 오므로, load에서도 준비됨으로 봅니다.
        onLoad={() => setReady(true)}
        referrerPolicy="no-referrer"
        data-testid={props.testId ?? 'preview-frame'}
        {...(props.autoHeight && height ? { style: { height: `${height}px` } } : {})}
      />
    </div>
  );
}
