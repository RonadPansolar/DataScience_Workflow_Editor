import { Lightbulb, Shuffle } from 'lucide-react';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { getTips } from '../tips/index.ts';
import type { RotationState } from '../tips/rotation.ts';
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
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary" onClick={() => rotation.next()}>
            <Shuffle className="size-4" aria-hidden="true" />
            다른 토막상식
          </button>
          <span className="muted text-xs" data-testid="tip-position">
            {state.index + 1} / {state.order.length} · {state.round}바퀴째
          </span>
        </div>
      ) : null}
    </section>
  );
}
