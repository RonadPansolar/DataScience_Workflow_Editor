import { useId, useState, type DragEvent } from 'react';
import { Upload } from 'lucide-react';
import { FilePickerButton } from './ui.tsx';

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/**
 * 파일을 끌어다 놓거나 단추로 고르는 칸. 라이브러리 사이트의 "파일 가져오기" 창과 같은 모양입니다(로드맵 편집기 정책안 24.5).
 * 끌기 없이도 단추로 같은 일을 하고(WCAG 2.5.7), 확장자가 아니라 읽은 내용으로 받을지 정합니다.
 */
export function FileDrop({
  label = '파일 고르기',
  hint,
  accept,
  onFile,
  disabled = false,
  picked = false,
  testId,
}: {
  /** 단추 이름. 한 화면에 칸이 여럿이면 무엇을 고르는지 적습니다. */
  label?: string;
  hint?: string;
  accept: string;
  onFile: (file: File) => void;
  disabled?: boolean;
  /** 이미 고른 파일이 있음: 단추를 덜 도드라지게 */
  picked?: boolean;
  testId?: string;
}) {
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const hintId = useId();

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    const { files, items } = event.dataTransfer;
    if (files.length === 0) return;
    if (files.length > 1) return setProblem(`파일을 하나만 놓으세요(놓은 파일 ${files.length}개).`);
    if (items[0]?.webkitGetAsEntry?.()?.isDirectory) return setProblem('폴더는 읽을 수 없습니다. 압축을 풀지 않은 파일을 그대로 놓으세요.');
    setProblem(null);
    onFile(files[0]!);
  }

  return (
    <div
      data-testid={testId}
      data-over={over ? '' : undefined}
      onDragEnter={(event) => {
        if (hasFiles(event) && !disabled) setOver(true);
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
        if (!disabled) setOver(true);
      }}
      onDragLeave={(event) => {
        // 칸 안의 글자나 단추 위를 지날 때는 나간 것이 아닙니다.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={handleDrop}
      className={`file-drop ${over ? 'is-over' : ''}`}
    >
      <Upload className="muted size-6" aria-hidden="true" />
      <p className="text-sm">{over ? '여기에 놓으면 파일을 읽습니다.' : '파일을 여기로 끌어 놓거나, 아래 단추로 고르세요.'}</p>
      <FilePickerButton
        label={label}
        accept={accept}
        onFile={(file) => {
          setProblem(null);
          onFile(file);
        }}
        disabled={disabled}
        variant={picked ? 'secondary' : 'primary'}
        describedBy={hint ? hintId : undefined}
      />
      {hint ? (
        <p id={hintId} className="muted text-xs">
          {hint}
        </p>
      ) : null}
      <p role="alert" className="text-sm font-medium text-red-800 empty:hidden dark:text-red-200">
        {problem}
      </p>
    </div>
  );
}
