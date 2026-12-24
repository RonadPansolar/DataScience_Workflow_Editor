import { X } from 'lucide-react';
import { useEffect, useRef, type MouseEvent } from 'react';
import { helpDocs } from '../../help/index.ts';

// 데이터베이스 편집기 도움말: 글 작성, 표 작성, 코드 작성, 수식 작성.
// 글은 help/db-editor/*.md에 있고 빌드할 때 HTML로 바뀝니다(vite/help-plugin.ts).

interface HelpDialogProps {
  readonly open: boolean;
  readonly topic: string;
  readonly onTopic: (topic: string) => void;
  readonly onClose: () => void;
  /** 어느 편집기의 글인지(help/<편집기>/). 기본은 데이터베이스 편집기 */
  readonly editor?: string;
  /** 열 때 그 제목으로 옮길 id(예: 규칙 설명 help-rules-n-9) */
  readonly anchor?: string | null;
}

export function HelpDialog({ open, topic, onTopic, onClose, editor = 'db-editor', anchor = null }: HelpDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const docs = helpDocs(editor);
  const doc = docs.find((candidate) => candidate.id === topic) ?? docs[0];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const target = anchor && open ? document.getElementById(anchor) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else bodyRef.current?.scrollTo({ top: 0 });
  }, [doc?.id, anchor, open]);

  // 글 안의 "#help-<글 id>" 링크는 주소를 바꾸지 않고 그 글을 엽니다.
  const onBodyClick = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-help-link]');
    if (!link) return;
    event.preventDefault();
    onTopic(link.dataset.helpLink ?? '');
  };

  const jump = (id: string) => {
    const target = bodyRef.current?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (!target) return;
    target.setAttribute('tabindex', '-1');
    target.focus();
    target.scrollIntoView({ block: 'start' });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="db-help-title"
      className="help-dialog"
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="help-dialog-head">
        <h2 id="db-help-title" className="text-base font-semibold">
          데이터베이스 편집기 도움말
        </h2>
        <button type="button" className="help-dialog-close" aria-label="도움말 닫기" onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="help-dialog-main">
        <nav aria-label="도움말 차례" className="help-dialog-nav">
          <ul>
            {docs.map((item) => (
              <li key={item.id}>
                <button type="button" className="help-nav-item" aria-current={item.id === doc?.id ? 'page' : undefined} onClick={() => onTopic(item.id)}>
                  <span className="font-semibold">{item.title}</span>
                  <span className="help-nav-summary">{item.summary}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {doc ? (
          <div ref={bodyRef} className="help-dialog-body" tabIndex={0} aria-label={`${doc.title} 본문`}>
            <article className="help-doc" aria-labelledby={`help-title-${doc.id}`}>
              <h3 id={`help-title-${doc.id}`} className="help-doc-title">
                {doc.title}
              </h3>
              <p className="help-doc-summary">{doc.summary}</p>
              <nav aria-label={`${doc.title} 목차`} className="help-toc">
                {doc.headings
                  .filter((heading) => heading.level === 2)
                  .map((heading) => (
                    <button key={heading.id} type="button" className="help-toc-item" onClick={() => jump(heading.id)}>
                      {heading.text}
                    </button>
                  ))}
              </nav>
              <div onClick={onBodyClick} dangerouslySetInnerHTML={{ __html: doc.html }} />
              {doc.sources.length ? (
                <section className="help-sources" aria-labelledby={`help-sources-${doc.id}`}>
                  <h4 id={`help-sources-${doc.id}`}>출처</h4>
                  <ul>
                    {doc.sources.map((source) => (
                      <li key={source.title}>
                        {source.url ? (
                          <a href={source.url} target="_blank" rel="noopener noreferrer">
                            {source.title}
                            <span className="sr-only">(새 탭에서 열림)</span>
                          </a>
                        ) : (
                          source.title
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </article>
          </div>
        ) : (
          <p className="p-6">도움말 글이 없습니다.</p>
        )}
      </div>
    </dialog>
  );
}
