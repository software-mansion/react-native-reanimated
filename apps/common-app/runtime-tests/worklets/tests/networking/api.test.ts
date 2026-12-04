import type { WorkletRuntime } from 'react-native-worklets';
import {
  createWorkletRuntime,
  isBundleModeEnabled,
  runOnRuntimeSync,
  runOnUISync,
  RuntimeKind,
} from 'react-native-worklets';

import {
  createTestValue,
  describe,
  expect,
  useWorkletRuntimes,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';
import { deriveEchoServerUrl } from '../../../ReJest/utils/serverUrl';
import { dispatchWorklet } from '../runLoop/dispatchWorklet';

const bundleModeEnabled = isBundleModeEnabled();

describe('networking API on Worklet Runtimes', () => {
  let workerRuntime!: WorkletRuntime;
  useWorkletRuntimes(1, (runtimes) => {
    [workerRuntime] = runtimes;
  });

  const testFn = bundleModeEnabled ? test : test.skip;

  const targets = [
    {
      runOnTarget: <T>(worklet: () => T) => runOnUISync(worklet),
      targetRuntime: 'UI',
    },
    {
      runOnTarget: <T>(worklet: () => T) =>
        runOnRuntimeSync(workerRuntime, worklet),
      targetRuntime: 'Worker',
    },
  ];

  targets.forEach(({ runOnTarget, targetRuntime }) => {
    describe(`on ${targetRuntime} Runtime`, () => {
      testFn('installs the networking globals', () => {
        const missingGlobals = runOnTarget(() => {
          'worklet';
          const globalNames = [
            'fetch',
            'Headers',
            'Request',
            'Response',
            'XMLHttpRequest',
            'Blob',
            'FileReader',
            'AbortController',
            'AbortSignal',
            'WebSocket',
          ];
          return globalNames
            .filter(
              (name) =>
                typeof (globalThis as unknown as Record<string, unknown>)[
                  name
                ] !== 'function'
            )
            .join(',');
        });

        expect(missingGlobals).toBe('');
      });

      testFn('installs fetch from the whatwg-fetch polyfill', () => {
        const isPolyfill = runOnTarget(() => {
          'worklet';
          return (
            (globalThis.fetch as unknown as { polyfill?: boolean }).polyfill ===
            true
          );
        });

        expect(isPolyfill).toBe(true);
      });

      testFn('XMLHttpRequest implements the state machine', () => {
        const outcome = runOnTarget(() => {
          'worklet';
          const xhr = new globalThis.XMLHttpRequest();
          if (xhr.UNSENT !== 0 || xhr.DONE !== 4) {
            return 'wrong state constants';
          }
          const initialReadyState: number = xhr.readyState;
          if (initialReadyState !== xhr.UNSENT) {
            return 'initial readyState is not UNSENT';
          }
          try {
            xhr.setRequestHeader('X-Test', 'value');
            return 'setRequestHeader did not throw before open';
          } catch {
            // Expected.
          }
          xhr.open('GET', 'https://example.com/');
          const openedReadyState: number = xhr.readyState;
          if (openedReadyState !== xhr.OPENED) {
            return 'readyState is not OPENED after open';
          }
          xhr.setRequestHeader('X-Test', 'value');
          if (xhr.getAllResponseHeaders() !== '') {
            return 'response headers are not empty before send';
          }
          return 'ok';
        });

        expect(outcome).toBe('ok');
      });
    });
  });

  test.each([RuntimeKind.UI, RuntimeKind.Worker])(
    'FileReader completes when started from a Promise continuation, runtime: **%s**',
    async (runtimeKind) => {
      const notification = `file_reader_from_continuation_${runtimeKind}`;
      const [flag, setFlag] = createTestValue('not_ok');

      /**
       * This is the shape of every `fetch` body read - `whatwg-fetch` starts
       * the read from a Promise continuation, which runs after the Worklets
       * microtask queue was already drained for the current task.
       */
      dispatchWorklet(() => {
        'worklet';
        Promise.resolve()
          .then(
            () =>
              new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(new Error('read failed'));
                reader.readAsText(new Blob(['content']) as unknown as Blob);
              })
          )
          .then((text) => setFlag(text, notification))
          .catch((error) => setFlag(String(error), notification));
      }, runtimeKind);

      await waitForNotification(notification);
      expect(flag.value).toBe('content');
    }
  );

  testFn('keeps requests independent across two Worklet Runtimes', async () => {
    const baseUrl = deriveEchoServerUrl();
    const [uiFlag, setUiFlag] = createTestValue('not_ok');
    const [workerFlag, setWorkerFlag] = createTestValue('not_ok');

    const request = (
      setFlag: (value: string, notification: string) => void,
      notification: string,
      size: number
    ) => {
      'worklet';
      const xhr = new globalThis.XMLHttpRequest();
      xhr.responseType = 'arraybuffer';
      xhr.onerror = () => setFlag('request errored', notification);
      xhr.onload = () => {
        const buffer = xhr.response as ArrayBuffer;
        setFlag(
          buffer.byteLength === size
            ? 'ok'
            : `wrong size: ${buffer.byteLength}`,
          notification
        );
      };
      xhr.open('GET', `${baseUrl}/echo/binary?size=${size}`);
      xhr.send();
    };

    dispatchWorklet(() => {
      'worklet';
      request(setUiFlag, 'two_runtimes_ui', 262144);
    }, RuntimeKind.UI);
    dispatchWorklet(() => {
      'worklet';
      request(setWorkerFlag, 'two_runtimes_worker', 65536);
    }, RuntimeKind.Worker);

    await waitForNotification('two_runtimes_ui');
    await waitForNotification('two_runtimes_worker');
    expect(uiFlag.value).toBe('ok');
    expect(workerFlag.value).toBe('ok');
  });

  testFn('survives a runtime disposed with a request in flight', async () => {
    const baseUrl = deriveEchoServerUrl();
    const [flag, setFlag] = createTestValue('not_ok');

    {
      const doomedRuntime = createWorkletRuntime({ name: 'doomedNetworking' });
      runOnRuntimeSync(doomedRuntime, () => {
        'worklet';
        const xhr = new globalThis.XMLHttpRequest();
        xhr.open('GET', `${baseUrl}/echo/delay?ms=10000`);
        xhr.send();
        return true;
      });
    }

    dispatchWorklet(() => {
      'worklet';
      const xhr = new globalThis.XMLHttpRequest();
      xhr.onerror = () => setFlag('request errored', 'after_teardown');
      xhr.onload = () =>
        setFlag(
          xhr.status === 200 ? 'ok' : `status ${xhr.status}`,
          'after_teardown'
        );
      xhr.open('GET', `${baseUrl}/echo/text`);
      xhr.send();
    }, RuntimeKind.Worker);

    await waitForNotification('after_teardown');
    expect(flag.value).toBe('ok');
  });

  testFn('skips installation when enableNetworking is false', () => {
    const runtime = createWorkletRuntime({
      enableNetworking: false,
      name: 'noNetworking',
    });
    const outcome = runOnRuntimeSync(runtime, () => {
      'worklet';
      const global = globalThis as unknown as Record<string, unknown>;
      // eslint-disable-next-line no-underscore-dangle
      if (global.__workletsNetworking !== undefined) {
        return 'native binding installed';
      }
      if (typeof global.fetch !== 'undefined') {
        return 'fetch installed';
      }
      return 'ok';
    });

    expect(outcome).toBe('ok');
  });
});
