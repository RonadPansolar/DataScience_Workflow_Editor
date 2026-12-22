/**
 * 항목을 동시에 limit개씩 처리합니다. 하나가 실패하면 새 항목을 시작하지 않고 첫 오류를 던집니다.
 * 결과는 입력 순서를 지킵니다.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  let firstError: unknown;

  async function run(): Promise<void> {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        results[index] = await worker(items[index]!, index);
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
      }
    }
  }

  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => run());
  await Promise.all(runners);
  if (failed) throw firstError;
  return results;
}
