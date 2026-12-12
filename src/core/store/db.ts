import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { EditorError } from '../errors.ts';
import type { SourceBundle } from '../source/types.ts';

// 원문 보관소(브라우저 IndexedDB)입니다(데이터베이스 편집기 정책 2절, 12.2).
// 이름을 dsl-editor로 두어, 같은 출처(github.io)를 쓰는 라이브러리 사이트의 저장 키(dsl:roadmap:*)와 겹치지 않게 합니다.
// 1단계는 원본 묶음, 파일 내용, 설정을 둡니다. 초안·보관 원문·편집 묶음은 3·4단계에서 판을 올려 더합니다.

export const DB_NAME = 'dsl-editor';
export const DB_VERSION = 1;

export interface SettingRecord {
  readonly key: string;
  readonly value: unknown;
}

export interface BlobRecord {
  /** 파일 바이트의 SHA-256. 같은 내용은 한 번만 저장합니다. */
  readonly sha256: string;
  readonly bytes: Uint8Array;
}

export interface EditorDBSchema extends DBSchema {
  sources: { key: string; value: SourceBundle; indexes: { loadedAt: string } };
  blobs: { key: string; value: BlobRecord };
  settings: { key: string; value: SettingRecord };
}

export type EditorDB = IDBPDatabase<EditorDBSchema>;
export type StoreName = 'sources' | 'blobs' | 'settings';
export const STORE_NAMES: readonly StoreName[] = ['sources', 'blobs', 'settings'];

export interface OpenOptions {
  readonly name?: string;
  /** 다른 탭이 새 판으로 저장소를 올리려 할 때 부릅니다. 이 연결은 닫힙니다. */
  readonly onVersionChange?: () => void;
}

export async function openEditorDB(options: OpenOptions = {}): Promise<EditorDB> {
  if (typeof indexedDB === 'undefined') {
    throw new EditorError('store.unavailable', '이 브라우저에서는 저장소(IndexedDB)를 쓸 수 없습니다. 최신 Chrome이나 Edge를 쓰세요.');
  }
  try {
    const db = await openDB<EditorDBSchema>(options.name ?? DB_NAME, DB_VERSION, {
      upgrade(database, oldVersion) {
        if (oldVersion < 1) {
          const sources = database.createObjectStore('sources', { keyPath: 'id' });
          sources.createIndex('loadedAt', 'loadedAt');
          database.createObjectStore('blobs', { keyPath: 'sha256' });
          database.createObjectStore('settings', { keyPath: 'key' });
        }
      },
      blocking() {
        db.close();
        options.onVersionChange?.();
      },
    });
    return db;
  } catch (cause) {
    throw new EditorError(
      'store.unavailable',
      '브라우저 저장소를 열지 못했습니다. 사생활 보호 창이거나 저장 공간이 모자랄 수 있습니다.',
      { cause },
    );
  }
}
