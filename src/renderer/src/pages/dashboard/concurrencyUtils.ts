/**
 * Runs an async worker over items with at most `concurrency` invocations in flight at once.
 * Individual worker rejections are swallowed so remaining items still complete.
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return
  const limit = Math.max(1, Math.min(Math.floor(concurrency), items.length))
  let nextIndex = 0

  const runWorker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const idx = nextIndex++
      try {
        await worker(items[idx])
      } catch {
        // Individual failure must not stop remaining items
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()))
}
