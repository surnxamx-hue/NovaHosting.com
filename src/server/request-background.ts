const pendingTasks = new Set<Promise<void>>();

/** Node keeps tasks alive in the background; Workers attach them through ctx.waitUntil(). */
export function scheduleBackgroundTask(task: Promise<unknown>): void {
  const settled = task.then(() => undefined, () => undefined);
  pendingTasks.add(settled);
  void settled.finally(() => pendingTasks.delete(settled));
}

export async function waitForBackgroundTasks(): Promise<void> {
  while (pendingTasks.size > 0) await Promise.all([...pendingTasks]);
}
