import { useLayoutEffect } from 'react';

/**
 * 파일을 놓는 칸 밖에 떨어뜨린 파일을 브라우저가 열어 편집기를 떠나는 일을 막습니다.
 * 받는 칸(FileDrop)과 편집 창(이미지 끌어 놓기)은 자기 일을 먼저 하고, 여기서는 남은 것만 받습니다.
 */
export function useStrayDropGuard(): void {
  // 화면이 문서에 들어가는 것과 같은 때에 붙입니다(useEffect는 그린 뒤라 그 사이에 놓은 파일을 놓침).
  useLayoutEffect(() => {
    const isFile = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'));
    const over = (event: DragEvent) => {
      if (!isFile(event) || event.defaultPrevented) return;
      event.preventDefault();
      // 글을 쓰는 곳(CodeMirror, 섀도 DOM 안)은 이미지를 받으므로 놓을 수 있게 둡니다.
      const editable = event.composedPath().some((target) => target instanceof HTMLElement && target.isContentEditable);
      if (!editable) event.dataTransfer!.dropEffect = 'none';
    };
    const drop = (event: DragEvent) => {
      if (isFile(event)) event.preventDefault();
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
}
