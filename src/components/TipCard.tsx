import { Lightbulb, Shuffle } from 'lucide-react';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getTips } from '../tips/index.ts';
import { roundProgress, type RotationState } from '../tips/rotation.ts';
import { tipRotation } from '../tips/today.ts';
import { ExternalLink } from './ui.tsx';

const noSubscribe = () => () => undefined;
const noState = (): RotationState | null => null;

/** 오늘의 토막상식(계획 6절): 첫 화면을 열 때마다 다음 글, "다른 토막상식"으로 또 다음 글. */
export function TipCard() {
  const rotation = tipRotation();
  const state = useSyncExternalStore(rotation?.subscribe ?? noSubscribe, rotation?.getState ?? noState);
  const advanced = useRef(false);

  // 화면을 그리기 전에 다음 글로 넘겨, 직전 글이 잠깐 보였다 바뀌지 않게 합니다.
  useLayoutEffect(() => {
    if (!rotation || advanced.current) return;
    advanced.current = true;
    rotation.next();
  }, [rotation]);

  const tips = getTips();
  const id = state ? state.order[state.index] : undefined;
  const tip = tips?.tips.find((candidate) => candidate.id === id);

  return (
    <section className="card tip-card" aria-labelledby="tip-heading" data-testid="tip-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="tip-heading" className="flex items-center gap-2 text-lg font-semibold">
          <Lightbulb className="size-5 text-amber-500" aria-hidden="true" />
          오늘의 토막상식
        </h2>
        {tip && tips ? <span className="chip chip-plain">{tips.categories[tip.category]}</span> : null}
      </div>
      {!tips ? (
        <p className="muted text-sm">토막상식 묶음을 읽지 못했습니다. data/tips.json을 확인하세요.</p>
      ) : tip ? (
        <>
          <div aria-live="polite">
            <p className="text-base font-semibold" data-testid="tip-headline" data-tip-id={tip.id}>
              {tip.headline}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {tip.summary.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <p className="mt-3 text-sm">
            <span className="muted">출처 </span>
            <ExternalLink href={tip.link.url}>{tip.link.title}</ExternalLink>
            <span className="muted"> · {tip.checked}에 확인</span>
          </p>
        </>
      ) : null}
      {rotation && state && tips ? (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-secondary" onClick={() => rotation.next()}>
              <Shuffle className="size-4" aria-hidden="true" />
              다른 토막상식
            </button>
            <span className="muted text-xs" data-testid="tip-position">
              {state.index + 1} / {state.order.length} · {state.round}바퀴째
            </span>
          </div>
          <RoundDetails state={state} headline={(tipId) => tips.tips.find((candidate) => candidate.id === tipId)?.headline ?? tipId} />
        </>
      ) : null}
    </section>
  );
}

/** 이번 바퀴에서 본 글 목록. 60개를 다 보면 겹친 글이 없는지 여기서 확인합니다. */
function RoundDetails({ state, headline }: { state: RotationState; headline: (id: string) => string }) {
  const progress = roundProgress(state);
  return (
    <details className="tip-round mt-3 text-sm" data-testid="tip-round">
      <summary className="cursor-pointer select-none">
        이번 바퀴에서 본 글 <span data-testid="tip-round-seen">{progress.seen.length}</span>개 · 남은 글 {progress.remaining}개 · 겹친 글{' '}
        <span data-testid="tip-round-repeated">{progress.repeated.length}</span>개
      </summary>
      <p className="muted mt-2 text-xs">
        {state.round}바퀴째의 차례입니다. 한 바퀴({state.order.length}개)를 다 보면 새로 섞고, 직전 글은 다음 바퀴의 첫 글로 오지 않습니다. 이 기록은 이 브라우저에만 있습니다.
      </p>
      <ol className="tip-round-list mt-2 list-decimal space-y-0.5 pl-6" data-testid="tip-round-list" tabIndex={0} aria-label="이번 바퀴에서 본 글 목록">
        {progress.seen.map((id) => (
          <li key={id} data-tip-id={id}>
            {headline(id)}
          </li>
        ))}
      </ol>
    </details>
  );
}
