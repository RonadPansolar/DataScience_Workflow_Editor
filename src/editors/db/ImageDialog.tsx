import { useId, useState } from 'react';
import type { PreparedImage } from '../../app/image-import.ts';
import { FormDialog } from '../../components/FormDialog.tsx';
import { assetName, DESC_PATTERN } from '../../core/image/image.ts';
import { tidyInput } from '../shared/tidy-input.ts';

// 이미지 넣기 창(정책 7.3, A-1·A-6·A-14): 이름의 설명, 대체 텍스트(필수), 폭을 받습니다.

export interface ImageChoice {
  readonly desc: string;
  readonly alt: string;
  readonly width: string;
}

export function ImageDialog({
  image,
  url,
  pageId,
  defaultDesc,
  taken,
  onConfirm,
  onCancel,
}: {
  image: PreparedImage | null;
  url: string | null;
  pageId: string;
  defaultDesc: string;
  taken: (name: string) => boolean;
  onConfirm: (choice: ImageChoice) => void;
  onCancel: () => void;
}) {
  const base = useId();
  const [desc, setDesc] = useState<string | null>(null);
  const [alt, setAlt] = useState('');
  const [width, setWidth] = useState('');
  const value = desc ?? defaultDesc;
  const name = image ? assetName(pageId, value, image.ext) : '';
  const reason = !image
    ? '이미지를 읽는 중입니다.'
    : !DESC_PATTERN.test(value)
      ? '설명은 영문 소문자·숫자·하이픈으로 씁니다(예: scale-chart).'
      : taken(name)
        ? `${name}이 이미 있습니다(A-14). 설명을 바꾸세요.`
        : !alt.trim()
          ? '대체 텍스트를 쓰세요(A-6). 그림이 보여 주는 결론을 한 문장으로 씁니다.'
          : width && !/^\d{1,4}$/.test(width)
            ? '폭은 픽셀 수(숫자)로 씁니다.'
            : null;
  return (
    <FormDialog
      open={image !== null}
      title="이미지 넣기"
      confirmLabel="넣기"
      disabledReason={reason}
      wide
      testId="image-dialog"
      onConfirm={() => onConfirm({ desc: value, alt: alt.trim(), width })}
      onCancel={onCancel}
    >
      {image && url ? (
        <div className="flex flex-wrap gap-4">
          <img src={url} alt="" className="max-h-48 max-w-[16rem] rounded border border-slate-300 object-contain dark:border-slate-600" />
          <div className="min-w-0 flex-1 space-y-1 text-xs">
            <p>
              {image.ext.toUpperCase()} · {Math.round(image.data.byteLength / 1024)}KB{image.width ? ` · ${image.width}×${image.height}px` : ''}
            </p>
            {image.notes.map((note) => (
              <p key={note} className="muted">
                {note}
              </p>
            ))}
          </div>
        </div>
      ) : null}
      <div>
        <label className="block font-medium" htmlFor={`${base}-desc`}>
          이름의 설명(영문)
        </label>
        <input id={`${base}-desc`} className="input mt-1 w-full" value={value} onChange={(event) => setDesc(tidyInput(event.target, (text) => text.toLowerCase()))} data-testid="image-desc" />
        <p className="muted mt-1 text-xs">
          파일 이름: <code>{name}</code> · 위치: <code>_assets/{pageId}/</code>
        </p>
      </div>
      <div>
        <label className="block font-medium" htmlFor={`${base}-alt`}>
          대체 텍스트(필수)
        </label>
        <input id={`${base}-alt`} className="input mt-1 w-full" value={alt} onChange={(event) => setAlt(event.target.value)} placeholder="그림이 보여 주는 결론 한 문장" data-testid="image-alt" />
      </div>
      <div>
        <label className="block font-medium" htmlFor={`${base}-width`}>
          폭(픽셀, 비워 두면 원래 크기)
        </label>
        <input id={`${base}-width`} className="input mt-1 w-32" inputMode="numeric" value={width} onChange={(event) => setWidth(tidyInput(event.target, (text) => text.trim()))} />
      </div>
    </FormDialog>
  );
}
