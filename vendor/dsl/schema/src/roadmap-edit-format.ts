/**
 * 작업자 편집(로드맵 편집기 정책안 24.4)의 모양과 상수. Zod를 쓰지 않습니다.
 *
 * 사이트의 첫 화면 묶음(탭 저장, 그리기)은 이 파일만 읽고, 파일을 검사하는 Zod 스키마(roadmap-edit.ts)는
 * 편집을 시작할 때 늦게 불러옵니다(24.9의 8). 두 파일의 모양이 같은지는 packages/schema/test가 봅니다.
 */

import type { EdgeShape } from './edge-shape.ts';

export const ROADMAP_EDIT_KIND = 'dsl.roadmap-edit';
export const ROADMAP_EDIT_SCHEMA_VERSION = 2;
/** 작업자 편집 파일 이름의 끝(24.5): roadmap-edit-<YYYY-MM-DD>.dsl-roadmap-edit.json */
export const ROADMAP_EDIT_FILE_SUFFIX = '.dsl-roadmap-edit.json';
/** 한 파일에 담을 수 있는 항목 수와 글자 수의 상한(들어오는 파일을 믿지 않음) */
export const ROADMAP_EDIT_LIMITS = { positions: 500, hidden: 500, nodes: 200, edges: 400, title: 80, description: 500, label: 40 } as const;
/**
 * 공용 로드맵 편집기의 판(정책안 22.1의 "로드맵 편집기 판", 24.7). 관리자 모드(편집기 웹앱)와 작업자 모드(라이브러리 사이트)가
 * 한 번호를 씁니다. 편집기 웹앱은 이 값을 로드맵 반영 커밋의 `Roadmap-Editor:` 줄에 쓰고, 작업자 모드는 작업자 편집 파일의
 * editor에 씁니다. 편집기 웹앱 자체의 판(package.json)과는 따로 올립니다.
 * 1.0.0: 관리자 모드(구축 5-3). 1.1.0: 작업자 모드와 작업자 편집 가져오기(구축 5-4, 같은 조작의 출력은 그대로라 MINOR).
 * 1.2.0: 화살표 모양 고치기(엣지의 fromShift·toShift·bends·labelAt, 내 연결선의 fromSide·toSide). 선택 필드만 더해 MINOR.
 * 1.3.0: 판단의 "아니오"를 단계의 되돌아가기가 대신하는 것을 받음(N-9), 관리자 모드의 확장 규칙(S·M·K·Q, 구축 6-2).
 */
export const ROADMAP_EDITOR_VERSION = '1.3.0';

export interface RoadmapEditPosition {
  readonly x: number;
  readonly y: number;
  /** 옮길 당시의 부모(단계) 노드 id. 부모가 없으면 '' */
  readonly p: string;
}

export type RoadmapEditNode =
  | {
      readonly id: string;
      readonly type: 'decision';
      readonly parent: string;
      readonly title: string;
      readonly description: string;
      readonly x?: number | undefined;
      readonly y?: number | undefined;
    }
  | {
      readonly id: string;
      readonly type: 'deliverable';
      readonly title: string;
      readonly description: string;
      readonly x?: number | undefined;
      readonly y?: number | undefined;
    };

export interface RoadmapEditEdge extends EdgeShape {
  readonly id: string;
  readonly type: 'sequence' | 'feedback' | 'branch';
  readonly from: string;
  readonly to: string;
  readonly label?: string | undefined;
}

/** 정본 위에 얹는 겹침(sessionStorage의 present, 작업자 편집 파일의 본문) */
export interface RoadmapEditOverlay {
  readonly positions: Readonly<Record<string, RoadmapEditPosition>>;
  readonly hidden: { readonly nodes: readonly string[]; readonly edges: readonly string[] };
  readonly nodes: readonly RoadmapEditNode[];
  readonly edges: readonly RoadmapEditEdge[];
}

/** 작업자 편집 파일(24.4) */
export interface RoadmapEditFile extends RoadmapEditOverlay {
  readonly kind: typeof ROADMAP_EDIT_KIND;
  readonly schemaVersion: typeof ROADMAP_EDIT_SCHEMA_VERSION;
  readonly editor: string;
  readonly basedOn: { readonly roadmap: string; readonly roadmapVersion: number };
}

/** 작업자가 만든 노드·엣지의 id 접두어(24.4) */
export const MY_PREFIX = 'my-';
export const isMyId = (id: string): boolean => id.startsWith(MY_PREFIX);
