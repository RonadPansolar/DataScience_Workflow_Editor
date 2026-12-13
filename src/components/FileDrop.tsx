import { useState, type DragEvent } from 'react';
import { FilePickerButton } from './ui.tsx';

/** 파일을 끌어 놓거나 단추로 고르는 자리. 끌기 없이도 단추로 같은 일을 합니다(WCAG 2.5.7). */
export function FileDrop({
  label,
  hint,
  accept,
  onFile,
  disabled,
  testId,
}: {
  label: string;
  hint: string;
  accept: string;
  onFile: (file: File) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const [over, setOver] = useState(false);

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    const file = event.dataTransfer.files[0];
    if (file) onFile(file);
  }

  return (
    <div
      data-testid={testId}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={handleDrop}
      className={`flex flex-col items-start gap-3 rounded-lg border-2 border-dashed p-5 sm:flex-row sm:items-center ${
        over
          ? 'border-teal-600 bg-teal-50 dark:border-teal-300 dark:bg-teal-950'
          : 'border-slate-300 dark:border-slate-600'
      }`}
    >
      <FilePickerButton label={label} accept={accept} onFile={onFile} disabled={disabled} variant="primary" />
      <p className="muted text-sm">{hint}</p>
    </div>
  );
}
