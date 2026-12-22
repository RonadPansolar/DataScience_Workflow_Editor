import type { StorageStatus } from '../core/store/persist.ts';

// 저장 상태와 작업 보관 알림(로드맵 편집기 정책안 18.3, 데이터베이스 편집기 정책 12.2).
// 화면 코드와 원문 보관소에 기대지 않는 순수 함수라 단위 시험에서 그대로 부릅니다.

/** 내보내지 않은 초안이 있고 마지막 작업 보관 파일이 이만큼 오래되면 내보내기를 권합니다. */
export const ARCHIVE_REMIND_MS = 7 * 24 * 60 * 60 * 1000;

export interface DraftBacklog {
  /** 마지막 작업 보관 파일 뒤에 바뀐(내보내지 않은) 초안 수 */
  readonly unexported: number;
  /** 그 초안 가운데 가장 먼저 바뀐 시각 */
  readonly oldestAt: string | null;
}

export const NO_DRAFTS: DraftBacklog = { unexported: 0, oldestAt: null };

/** 마지막 작업 보관 파일 뒤에 바뀐 초안을 셉니다(합쳐진 묶음의 초안은 지워지므로 세지 않음). */
export function draftBacklog(drafts: readonly { readonly updatedAt: string }[], lastArchiveExportAt: string | null): DraftBacklog {
  const since = lastArchiveExportAt ? Date.parse(lastArchiveExportAt) : Number.NEGATIVE_INFINITY;
  let unexported = 0;
  let oldestAt: string | null = null;
  for (const draft of drafts) {
    if (!(Date.parse(draft.updatedAt) > since)) continue;
    unexported += 1;
    if (oldestAt === null || draft.updatedAt < oldestAt) oldestAt = draft.updatedAt;
  }
  return { unexported, oldestAt };
}

export interface ArchiveReminder {
  /** 작업 보관 파일을 권할 때인가 */
  readonly due: boolean;
  readonly unexported: number;
  /** 마지막으로 내보낸 뒤 지난 날 수. 내보낸 적이 없으면 null */
  readonly daysSinceExport: number | null;
}

/**
 * 내보내지 않은 초안이 있고, 마지막 작업 보관 파일이 7일보다 오래되면 권합니다.
 * 한 번도 내보낸 적이 없으면 가장 오래된 초안이 바뀐 때부터 7일을 잽니다.
 */
export function archiveReminder(backlog: DraftBacklog, lastExportAt: string | null, now: number): ArchiveReminder {
  const lastExport = lastExportAt ? Date.parse(lastExportAt) : Number.NaN;
  const daysSinceExport = Number.isNaN(lastExport) ? null : Math.max(0, Math.floor((now - lastExport) / 86_400_000));
  if (backlog.unexported <= 0) return { due: false, unexported: 0, daysSinceExport };
  const since = Number.isNaN(lastExport) ? (backlog.oldestAt ? Date.parse(backlog.oldestAt) : Number.NaN) : lastExport;
  return { due: !Number.isNaN(since) && now - since > ARCHIVE_REMIND_MS, unexported: backlog.unexported, daysSinceExport };
}

export type SaveTone = 'ok' | 'warn' | 'error' | 'pending';

export interface SaveStatus {
  readonly tone: SaveTone;
  readonly icon: '✓' | '▲' | '⊗' | '…';
  /** 상태 표시줄 칸에 쓰는 짧은 글 */
  readonly label: string;
  /** 원인과 다음 행동을 말하는 한두 문장 */
  readonly detail: string;
  readonly reminder: ArchiveReminder;
}

export interface SaveInput {
  readonly ready: boolean;
  readonly dbError: string | null;
  readonly storage: StorageStatus | null;
  readonly lastArchiveExportAt: string | null;
  readonly drafts: DraftBacklog;
}

export function describeSaveStatus(input: SaveInput, now: number): SaveStatus {
  const reminder = archiveReminder(input.drafts, input.lastArchiveExportAt, now);
  const remindText = reminder.due
    ? ` 내보내지 않은 초안 ${reminder.unexported}개가 있고 작업 보관 파일을 7일 넘게 내보내지 않았습니다. 작업 보관 파일을 내보내 두세요.`
    : '';
  if (input.dbError) {
    return {
      tone: 'error',
      icon: '⊗',
      label: '저장 실패',
      detail: `브라우저 저장소를 쓸 수 없습니다(${input.dbError}). 사생활 보호 창이면 일반 창에서 열고, 저장 공간이 모자라면 다른 사이트의 데이터를 지운 뒤 다시 여세요.`,
      reminder,
    };
  }
  if (!input.ready || !input.storage) {
    return { tone: 'pending', icon: '…', label: '저장소 확인 중', detail: '브라우저 저장소를 여는 중입니다.', reminder };
  }
  if (input.storage.persisted === false) {
    return {
      tone: 'warn',
      icon: '▲',
      label: '임시 저장소',
      detail: `이 브라우저가 영구 저장을 받아 주지 않아, 저장 공간이 모자라면 브라우저가 이 편집기의 데이터를 지울 수 있습니다. 작업 보관 파일을 내보내 두세요.${remindText}`,
      reminder,
    };
  }
  if (reminder.due) {
    return { tone: 'warn', icon: '▲', label: '작업 보관 파일을 내보낼 때', detail: remindText.trim(), reminder };
  }
  return {
    tone: 'ok',
    icon: '✓',
    label: input.storage.persisted ? '영구 저장' : '브라우저 저장소',
    detail: input.storage.persisted
      ? '이 브라우저가 영구 저장을 받아 주어, 브라우저 데이터를 직접 지우지 않으면 남습니다.'
      : '이 브라우저는 영구 저장 여부를 알려 주지 않습니다. 다른 기기로 옮기거나 백업할 때는 작업 보관 파일을 씁니다.',
    reminder,
  };
}
