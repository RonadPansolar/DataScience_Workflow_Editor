/**
 * 실험 시퀀스 파일(*.dsl-sequence.json)의 공개 JSON Schema(로드맵 편집기 정책안 24.10의 12). 빌드 스크립트가 .generated/schemas/와
 * 사이트의 /schemas/에 씁니다. Zod의 JSON Schema 변환기를 쓰므로 브라우저 묶음에 넣지 않습니다.
 */
import { z } from 'zod';
import { sequenceSchema } from './sequence.ts';

export function sequenceJsonSchema(): Record<string, unknown> {
  return {
    $id: 'dsl-sequence.schema.json',
    title: '실험 시퀀스 파일(dsl.sequence)',
    ...z.toJSONSchema(sequenceSchema, { io: 'input' }),
  };
}
