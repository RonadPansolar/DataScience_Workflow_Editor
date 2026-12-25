import { useEffect, useState } from 'react';
import { buildConvertLibrary, type ConvertLibrary } from '../core/convert/context.ts';
import type { ConvertContext } from '../core/convert/types.ts';
import type { KbIndex } from '../core/kb/kb-index.ts';
import type { SourceBundle } from '../core/source/types.ts';
import { getLibraryData } from './library-data.ts';
import { appStore } from './store.ts';

// 변환기가 쓰는 색인(링크 대상, 템플릿 순서, 태그, 노트북 라벨)을 원본 묶음마다 한 번 만듭니다.
// 수식 검사(B-32)는 사이트와 같은 KaTeX를 처음 쓸 때 내려받습니다.

const cache = new Map<string, Promise<ConvertLibrary>>();

/** 변환기 색인과, 원본 묶음의 파일을 경로로 읽는 함수 */
export interface SourceFiles {
  readonly library: ConvertLibrary;
  readonly read: (path: string) => Uint8Array | undefined;
  /** 원본 묶음의 지식 베이스(초안을 얹지 않은 것) */
  readonly kb: KbIndex;
}

const fileCache = new Map<string, Promise<SourceFiles>>();

/** 원본 묶음의 지식 베이스·템플릿·태그·노트북 파일을 읽어 변환기 색인을 만듭니다. */
export function getSourceFiles(bundle: SourceBundle): Promise<SourceFiles> {
  let pending = fileCache.get(bundle.id);
  if (!pending) {
    pending = (async () => {
      const data = await getLibraryData(bundle);
      // 변환기와 내보내기에는 글 파일(페이지, 템플릿, tags.json, 노트북)만 있으면 됩니다. 이미지는 경로만 씁니다.
      const files = new Map<string, Uint8Array>();
      await Promise.all(
        bundle.files.filter((file) => /\.(mdx?|json|ipynb)$/.test(file.path)).map(async (file) => {
          const bytes = await appStore.readFile(file.sha256);
          if (bytes) files.set(file.path, bytes);
        }),
      );
      const read = (path: string) => files.get(path);
      const library = buildConvertLibrary({ kb: data.kb, read, paths: bundle.files.map((file) => file.path) });
      return { library, read, kb: data.kb };
    })();
    pending.catch(() => fileCache.delete(bundle.id));
    fileCache.set(bundle.id, pending);
  }
  return pending;
}

export function getConvertLibrary(bundle: SourceBundle): Promise<ConvertLibrary> {
  let pending = cache.get(bundle.id);
  if (!pending) {
    pending = getSourceFiles(bundle).then((files) => files.library);
    pending.catch(() => cache.delete(bundle.id));
    cache.set(bundle.id, pending);
  }
  return pending;
}

export function useSourceFiles(bundle: SourceBundle | null): SourceFiles | null {
  const [state, setState] = useState<{ id: string; files: SourceFiles } | null>(null);
  useEffect(() => {
    if (!bundle) return;
    let cancelled = false;
    void getSourceFiles(bundle).then((files) => {
      if (!cancelled) setState({ id: bundle.id, files });
    });
    return () => {
      cancelled = true;
    };
  }, [bundle]);
  return bundle && state?.id === bundle.id ? state.files : null;
}

let mathCheck: Promise<NonNullable<ConvertContext['checkMath']>> | null = null;

/** KaTeX로 수식을 읽어 보는 검사(B-32). 처음 부를 때 KaTeX를 내려받습니다. */
export function loadMathCheck(): Promise<NonNullable<ConvertContext['checkMath']>> {
  mathCheck ??= import('katex').then((module) => {
    const katex = module.default;
    return (tex: string, display: boolean) => {
      try {
        katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', output: 'mathml' });
        return null;
      } catch (error) {
        return error instanceof Error ? error.message.replace(/^KaTeX parse error: /, '') : String(error);
      }
    };
  });
  return mathCheck;
}

let mathRender: Promise<(tex: string, display: boolean) => string | null> | null = null;

/** 미리보기 수식(MathML). 사이트와 같은 KaTeX로 그리고, 읽지 못하면 null(원문을 보임) */
export function loadMathRender(): Promise<(tex: string, display: boolean) => string | null> {
  mathRender ??= import('katex').then((module) => {
    const katex = module.default;
    const cache = new Map<string, string | null>();
    return (tex: string, display: boolean) => {
      const key = `${display ? 'D' : 'I'}${tex}`;
      if (cache.has(key)) return cache.get(key)!;
      let html: string | null;
      try {
        html = katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', output: 'mathml', trust: false });
      } catch {
        html = null;
      }
      if (cache.size > 2000) cache.clear();
      cache.set(key, html);
      return html;
    };
  });
  return mathRender;
}

/** 미리보기 수식 함수. 처음 부를 때 KaTeX를 내려받습니다. */
export function useMathRender(): ((tex: string, display: boolean) => string | null) | null {
  const [render, setRender] = useState<((tex: string, display: boolean) => string | null) | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadMathRender().then((fn) => {
      if (!cancelled) setRender(() => fn);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return render;
}

/** enabled일 때 KaTeX를 내려받아 수식 검사 함수를 돌려줍니다. */
export function useMathCheck(enabled: boolean): ConvertContext['checkMath'] | undefined {
  const [check, setCheck] = useState<ConvertContext['checkMath'] | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadMathCheck().then((fn) => {
      if (!cancelled) setCheck(() => fn);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return enabled ? check : undefined;
}
