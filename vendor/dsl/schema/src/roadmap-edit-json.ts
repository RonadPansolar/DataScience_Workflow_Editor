/**
 * 작업자 편집 파일의 공개 JSON Schema(로드맵 편집기 정책안 24.10의 12). 빌드 스크립트가 .generated/schemas/와
 * 사이트의 /schemas/에 씁니다. Zod의 JSON Schema 변환기를 쓰므로 브라우저 묶음에 넣지 않습니다(따로 떼어 둔 까닭).
 */
import { z } from 'zod';
import { roadmapEditFileSchema } from './roadmap-edit.ts';

export function roadmapEditJsonSchema(): Record<string, unknown> {
  return {
    $id: 'dsl-roadmap-edit.schema.json',
    title: '작업자 편집 파일(dsl.roadmap-edit)',
    ...z.toJSONSchema(roadmapEditFileSchema, { io: 'input' }),
  };
}
