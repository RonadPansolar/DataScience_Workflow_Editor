/** MAJOR.MINOR.PATCH 판을 비교합니다. a가 새로우면 양수, 같으면 0, 오래되면 음수입니다. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa.parts[i] ?? 0) - (pb.parts[i] ?? 0);
    if (diff !== 0) return diff;
  }
  // 1.0.0-beta는 1.0.0보다 앞섭니다.
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && pb.pre) return pa.pre < pb.pre ? -1 : pa.pre > pb.pre ? 1 : 0;
  return 0;
}

export const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parseVersion(text: string): { parts: number[]; pre: string | null } {
  const match = VERSION_PATTERN.exec(text);
  if (!match) throw new Error(`판 모양이 아닙니다: ${text}`);
  return { parts: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ?? null };
}
