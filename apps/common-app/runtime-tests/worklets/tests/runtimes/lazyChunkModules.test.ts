import { createWorkletRuntime, runOnRuntimeSync } from 'react-native-worklets';

import { describe, expect, test } from '../../../ReJest/RuntimeTestsApi';

describe('lazy chunk module evaluation', () => {
  test('does not parse definitions already registered on a Worker Runtime', () => {
    const runtime = createWorkletRuntime({ name: 'lazy module definitions' });
    const result = runOnRuntimeSync(runtime, () => {
      'worklet';
      const metroGlobal = globalThis as unknown as {
        __r: {
          (id: number): number;
          getModules: () => Map<number, unknown>;
        };
        __METRO_GLOBAL_PREFIX__?: string;
        __workletsEvaluateLazyBundle: (path: string, body: string) => void;
      };
      const metroRequire = metroGlobal.__r;
      const existingId = metroRequire.getModules().keys().next().value;
      const moduleId = 2147483000;
      const define = `${metroGlobal.__METRO_GLOBAL_PREFIX__ ?? ''}__d`;
      metroGlobal.__workletsEvaluateLazyBundle(
        'runtime-tests/split-module-fixture.bundle',
        JSON.stringify({
          workletsModules: [
            [existingId, 'this is deliberately invalid JavaScript', 0],
            [
              moduleId,
              `${define}(function (global, require, importDefault, importAll, module) { module.exports = 42; }, ${moduleId}, []);`,
              3,
            ],
          ],
        })
      );
      metroGlobal.__workletsEvaluateLazyBundle(
        'runtime-tests/overlapping-module-fixture.bundle',
        JSON.stringify({
          workletsModules: [
            [moduleId, 'this is also deliberately invalid JavaScript', 0],
          ],
        })
      );
      return metroRequire(moduleId);
    });

    expect(result).toBe(42);
  });
});
