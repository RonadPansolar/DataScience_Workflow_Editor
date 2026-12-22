import { z } from 'zod';
import { sourceTargetSchema } from '../source/types.ts';
import type { EditorDB } from './db.ts';

/** 설정 키마다 값의 모양을 정합니다. 작업 보관 파일을 가져올 때도 이 스키마로 검사합니다. */
export const SETTING_SCHEMAS = {
  /** 지금 기준으로 쓰는 원본 묶음 */
  activeSourceId: z.string().regex(/^src-[0-9A-HJKMNP-TV-Z]{26}$/),
  /** GitHub에서 불러올 저장소와 브랜치 */
  sourceTarget: sourceTargetSchema,
  /** 마지막으로 작업 보관 파일을 내보낸 시각 */
  lastArchiveExportAt: z.iso.datetime(),
  /** 지금 고치는 편집 묶음(3단계) */
  activeBundleId: z.string().regex(/^bnd-[0-9A-HJKMNP-TV-Z]{26}$/),
  /** 영구 저장을 요청한 기록 */
  persistence: z.strictObject({ requestedAt: z.iso.datetime(), granted: z.boolean().nullable() }),
} as const;

export type SettingKey = keyof typeof SETTING_SCHEMAS;

/** 이 브라우저에만 뜻이 있는 설정. 작업 보관 파일에 담지 않고, 가져올 때도 이 브라우저의 값을 지킵니다. */
export const BROWSER_LOCAL_SETTINGS: ReadonlySet<string> = new Set<SettingKey>(['persistence']);
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_SCHEMAS)[K]>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTING_SCHEMAS, key);
}

/** 값이 없거나 모양이 틀리면 undefined를 돌려줍니다. */
export async function getSetting<K extends SettingKey>(db: EditorDB, key: K): Promise<SettingValue<K> | undefined> {
  const record = await db.get('settings', key);
  if (!record) return undefined;
  const parsed = SETTING_SCHEMAS[key].safeParse(record.value);
  return parsed.success ? (parsed.data as SettingValue<K>) : undefined;
}

export async function setSetting<K extends SettingKey>(db: EditorDB, key: K, value: SettingValue<K>): Promise<void> {
  const parsed = SETTING_SCHEMAS[key].parse(value);
  await db.put('settings', { key, value: parsed });
}

export async function deleteSetting(db: EditorDB, key: SettingKey): Promise<void> {
  await db.delete('settings', key);
}
