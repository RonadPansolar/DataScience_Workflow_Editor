/**
 * @dsl/validate/sequence-problems — 레시피·시퀀스의 검사 문장(checkExtension의 Q)을 화면의 글로(로드맵 편집기 정책안 12.7, 13.5).
 *
 * 편집기의 레시피 작성기와 사이트의 시퀀스 작성기가 "고칠 것 N"의 상자와 문제 목록에 같은 글을 씁니다. 무엇이 문제인지와,
 * 어디에서 무엇을 하면 되는지를 적습니다. 할 일의 글은 두 화면에 똑같이 있는 칸 이름("순서·메모", "견줄 조합", "뺀 작업" 등)을 씁니다.
 */
import { methodsFor, type MethodInfo, type SequenceBody, type SequenceTask } from './sequence.ts';

export interface ProblemReason {
  /** 무엇이 문제인지 */
  readonly what: string;
  /** 어디에서 무엇을 하면 되는지. 정해 둔 길이 없는 문제는 null */
  readonly todo: string | null;
}

/** 검사 문장의 id와 단계 key를 화면의 이름으로 바꿉니다. 규칙 번호와 파일 경로는 뗀 문장을 받습니다. */
export function readableFinding(message: string, body: SequenceBody, tasks: readonly SequenceTask[], methods: ReadonlyMap<string, MethodInfo>): string {
  const place = new Map(tasks.map((task) => [task.id, task]));
  const slots = new Map<string, string>(tasks.flatMap((task) => task.slots.map((slot) => [`${task.id}.${slot.id}`, slot.title] as const)));
  const taskOf = new Map(body.steps.map((step) => [step.key, place.get(step.task)?.title ?? step.task]));
  return message
    .replace(/(뒤의 )?단계 (s\d+)(?:\([a-z0-9-]+\))?/g, (whole, later: string | undefined, key: string) => (taskOf.has(key) ? `${later ?? ''}"${taskOf.get(key)}"` : whole))
    .replace(/ (s\d+)\([a-z0-9-]+\)/g, (whole, key: string) => (taskOf.has(key) ? ` "${taskOf.get(key)}"` : whole))
    .replace(/"([a-z0-9-]+(?:\.[a-z0-9-]+)?)"/g, (whole, id: string) => {
      const name = methods.get(id)?.title ?? slots.get(id) ?? place.get(id)?.title;
      return name ? `"${name}"` : whole;
    })
    .replace(/\b[a-z]{2}-\d+[a-z0-9-]*\b|\btask-[a-z0-9-]+\b/g, (id) => place.get(id)?.title ?? id);
}

/** 규칙마다 화면에서 할 일. 문장으로 갈리는 Q-2·Q-3은 아래에서 고릅니다. */
const TODO: Readonly<Record<string, string>> = {
  'Q-4': '"기본 정보와 데이터"의 값이 맞는지 보고, 맞으면 이 방법을 끄고 다른 방법을 고르세요.',
  'Q-5': '"견줄 조합"에서 시드를 줄이거나 "골라서 견주기"로 조합을 줄이세요.',
  'Q-6': '"견줄 조합"에서 시드를 줄이거나 "골라서 견주기"로 조합을 줄이세요.',
  'Q-7': '그 작업의 "순서·메모"에서 자리를 바꾸거나 빼세요.',
  'Q-8': '맨 아래 "뺀 작업"에서 까닭을 적거나 "넣기"를 누르세요.',
  'Q-10': '이 방법을 끄고 다른 방법을 고르세요.',
};

export interface ExplainContext {
  readonly tasks: readonly SequenceTask[];
  readonly methods: ReadonlyMap<string, MethodInfo>;
  readonly phaseTitle: (id: string) => string;
  /** 고를 방법이 하나도 없는 슬롯에서 할 일. 관리자는 방법을 만들 수 있고 작업자는 기다려야 해서 화면마다 다릅니다. */
  readonly noMethod: string;
  /** 공개 전인 방법을 골랐을 때 할 일 */
  readonly unpublished: string;
}

/** 문제의 까닭과 할 일 */
export function explainFinding(finding: { readonly rule: string; readonly message: string }, body: SequenceBody, context: ExplainContext): ProblemReason {
  const { tasks, methods, phaseTitle } = context;
  const what = readableFinding(finding.message, body, tasks, methods);
  const key = /단계 (s\d+)/.exec(finding.message)?.[1];
  const task = tasks.find((item) => item.id === body.steps.find((step) => step.key === key)?.task);
  const place = task ? `"${phaseTitle(task.phase)}" 단계의 "${task.title}"에서` : '';
  const empty = /슬롯 "[a-z0-9-]+\.([a-z0-9-]+)"에서 (\d+)개 이상 골라야/.exec(finding.message);
  const slot = task?.slots.find((item) => item.id === empty?.[1]);
  if (slot) {
    return {
      what: `"${slot.title}"에 쓸 방법을 아직 고르지 않았습니다.`,
      todo: methodsFor(slot, methods).length ? `${place} "${slot.title}" 아래의 방법을 ${empty![2]}개 이상 켜세요.` : context.noMethod,
    };
  }
  if (finding.rule === 'Q-2' && finding.message.includes('공개 상태가 아닙니다')) return { what, todo: `${place} ${context.unpublished}`.trim() };
  if (finding.rule === 'Q-3' && task) return { what, todo: `${place} 방법을 켜거나 꺼서 수를 맞추세요.` };
  return { what, todo: TODO[finding.rule] ?? null };
}
