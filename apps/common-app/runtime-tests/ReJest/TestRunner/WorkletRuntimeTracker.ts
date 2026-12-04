import type { WorkletRuntime } from 'react-native-worklets';
import {
  createWorkletRuntime,
  runOnRuntimeAsyncWithId,
  runOnRuntimeSyncWithId,
  runOnUISync,
} from 'react-native-worklets';

const DESTRUCTION_TIMEOUT_MS = 5000;
const COLLECTION_RETRY_DELAY_MS = 20;

export type TrackedWorkletRuntime = {
  runtimeId: number;
  name: string;
  hasQueue: boolean;
};

type CreateWorkletRuntime = (...args: unknown[]) => WorkletRuntime;

export class WorkletRuntimeTracker {
  private _tracked: TrackedWorkletRuntime[] | null = null;
  private _originalCreate: CreateWorkletRuntime | null = null;

  public startTracking() {
    this.restoreCreate();
    const proxy = getProxy();
    const originalCreate = proxy.createWorkletRuntime;
    const tracked: TrackedWorkletRuntime[] = [];
    proxy.createWorkletRuntime = (...args: unknown[]) => {
      const runtime = originalCreate(...args);
      const [, , useDefaultQueue, customQueue] = args;
      tracked.push({
        runtimeId: runtime.runtimeId,
        name: runtime.name,
        hasQueue: useDefaultQueue === true || customQueue !== undefined,
      });
      return runtime;
    };
    this._tracked = tracked;
    this._originalCreate = originalCreate;
  }

  public createRuntimes(count: number, namePrefix: string): WorkletRuntime[] {
    if (this._tracked === null) {
      throw new Error(
        '[ReJest] Worklet Runtimes for a test can only be created while the test runs. Use `useWorkletRuntimes` at describe level or `getWorkletRuntimes` inside the test.'
      );
    }
    return Array.from({ length: count }, (_, index) =>
      createWorkletRuntime({ name: `${namePrefix} #${index}` })
    );
  }

  public async stopTrackingAndFindAlive(): Promise<TrackedWorkletRuntime[]> {
    const tracked = this._tracked ?? [];
    this.restoreCreate();
    this._tracked = null;
    if (tracked.length === 0) {
      return [];
    }
    const deadline = Date.now() + DESTRUCTION_TIMEOUT_MS;
    const pendingCollections = new Set<number>();
    for (;;) {
      collectGarbage();
      const alive = findAlive(tracked);
      if (alive.length === 0 || Date.now() >= deadline) {
        return alive;
      }
      alive.forEach((runtime) =>
        collectGarbageOnRuntime(runtime, pendingCollections)
      );
      await new Promise((resolve) =>
        setTimeout(resolve, COLLECTION_RETRY_DELAY_MS)
      );
    }
  }

  private restoreCreate() {
    if (this._originalCreate !== null) {
      getProxy().createWorkletRuntime = this._originalCreate;
      this._originalCreate = null;
    }
  }
}

function collectGarbage() {
  globalThis.gc?.();
  runOnUISync(() => {
    'worklet';
    globalThis.gc?.();
  });
  globalThis.gc?.();
}

function findAlive(tracked: TrackedWorkletRuntime[]) {
  return tracked.filter(({ runtimeId }) =>
    getProxy().isRuntimeAlive(runtimeId)
  );
}

function collectGarbageOnRuntime(
  { runtimeId, hasQueue }: TrackedWorkletRuntime,
  pendingCollections: Set<number>
) {
  if (!hasQueue) {
    collectGarbageOnQueuelessRuntime(runtimeId);
    return;
  }
  if (pendingCollections.has(runtimeId)) {
    return;
  }
  pendingCollections.add(runtimeId);
  const settle = () => pendingCollections.delete(runtimeId);
  runOnRuntimeAsyncWithId(runtimeId, runGarbageCollection).then(settle, settle);
}

function collectGarbageOnQueuelessRuntime(runtimeId: number): boolean {
  try {
    runOnRuntimeSyncWithId(runtimeId, runGarbageCollection);
    return true;
  } catch {
    return false;
  }
}

function runGarbageCollection() {
  'worklet';
  globalThis.gc?.();
}

function getProxy() {
  return globalThis.__workletsModuleProxy as unknown as {
    createWorkletRuntime: CreateWorkletRuntime;
    isRuntimeAlive: (runtimeId: number) => boolean;
  };
}
