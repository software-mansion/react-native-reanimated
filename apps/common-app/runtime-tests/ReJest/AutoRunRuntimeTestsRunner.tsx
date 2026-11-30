/* eslint-disable @typescript-eslint/no-var-requires */
import type { ReactNode } from 'react';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { RuntimeTestSuite } from '../types';
import type { TestConfiguration, TestProgress, TestRunSummary } from './types';
import { setFullRun } from './utils/fullRun';
import { applyIsolationCheck } from './utils/isolationCheck';
import type { DeclaredSuite } from './utils/remoteProtocol';
import { runWithRemoteReporter } from './utils/remoteReporter';
import { RenderLock } from './utils/RenderLock';
import { declareSuites, selectSuitesToRun } from './utils/suiteSelection';

// IMPORTANT: do not statically import `./RuntimeTestsApi` or anything else that pulls in
// react-native-reanimated. The framework is loaded lazily once the host sends `start`, so
// a Worklets-only run never loads reanimated at all — the Reanimated entry point preloads
// it explicitly at boot instead.
//
// `RenderLock`, `runWithRemoteReporter` and `applyIsolationCheck` are safe — they depend on
// `react-native-worklets` / `react-native` only, no reanimated.

let renderLock: RenderLock = new RenderLock();

export interface AutoRunConfig {
  wsUrl: string;
}

interface AutoRunRuntimeTestsRunnerProps {
  tests: RuntimeTestSuite[];
  autoRun: AutoRunConfig;
  library: string;
  forbidReanimated?: boolean;
  warmUp?: () => Promise<void>;
}

export default function AutoRunRuntimeTestsRunner({
  tests,
  autoRun,
  library,
  forbidReanimated,
  warmUp,
}: AutoRunRuntimeTestsRunnerProps) {
  const [component, setComponent] = useState<ReactNode | null>(null);
  const [status, setStatus] = useState<string>(
    `Connecting to ${autoRun.wsUrl}…`
  );
  const [progress, setProgress] = useState<TestProgress | null>(null);
  const testsRef = useRef(tests);
  const forbidReanimatedRef = useRef(forbidReanimated);
  const warmUpRef = useRef(warmUp);
  const declaredSuites = JSON.stringify(declareSuites(tests));

  useLayoutEffect(() => {
    testsRef.current = tests;
    forbidReanimatedRef.current = forbidReanimated;
    warmUpRef.current = warmUp;
  });

  useEffect(() => {
    if (renderLock) {
      renderLock.unlock();
    }
  }, [component]);

  useEffect(() => {
    let cancelled = false;

    const teardown = runWithRemoteReporter({
      wsUrl: autoRun.wsUrl,
      library,
      declaredSuites: JSON.parse(declaredSuites) as DeclaredSuite[],
      onStatus: (message) => {
        if (!cancelled) {
          setStatus(message);
        }
      },
      onUncaughtFatalError: (message) => {
        const { recordUncaughtFatalError } = require('./RuntimeTestsApi') as {
          recordUncaughtFatalError: (message: string) => boolean;
        };
        recordUncaughtFatalError(message);
      },
      onStart: async ({ only, full, reportSuiteFinished, requestReload }) => {
        setFullRun(!!full);
        const selected = selectSuitesToRun(testsRef.current, only, full);
        const forbidReanimatedInRun = !!forbidReanimatedRef.current;

        const { configure, importRuntimeTestSuite, runTests } =
          require('./RuntimeTestsApi') as {
            configure: (config: TestConfiguration) => RenderLock;
            importRuntimeTestSuite: (
              name: string,
              importTest: () => void
            ) => void;
            runTests: () => Promise<TestRunSummary>;
          };

        selected.forEach((test) =>
          importRuntimeTestSuite(test.testSuiteName, test.importTest)
        );
        renderLock = configure({
          render: setComponent,
          onProgress: setProgress,
          onSuiteFinished: reportSuiteFinished,
          onReloadRequested: (resumeFromSuite, summarySoFar) =>
            requestReload(
              resumeFromSuite,
              applyIsolationCheck(summarySoFar, forbidReanimatedInRun)
            ),
        });
        const currentWarmUp = warmUpRef.current;
        if (currentWarmUp) {
          await currentWarmUp();
        }
        return applyIsolationCheck(await runTests(), forbidReanimatedInRun);
      },
    });

    return () => {
      cancelled = true;
      teardown();
    };
  }, [autoRun.wsUrl, library, declaredSuites]);

  return (
    <View style={styles.flexOne}>
      <Text style={styles.statusText}>{status}</Text>
      {progress ? (
        <View style={styles.progressBlock}>
          <Text style={styles.progressCount}>
            Running test {progress.current} of {progress.total}
          </Text>
          <Text style={styles.progressName} numberOfLines={2}>
            {progress.currentName}
          </Text>
        </View>
      ) : null}
      {component || null}
    </View>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
    flexDirection: 'column',
  },
  statusText: {
    fontSize: 14,
    color: 'navy',
    alignSelf: 'center',
    paddingVertical: 6,
  },
  progressBlock: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  progressCount: {
    fontSize: 13,
    fontWeight: '600',
    color: 'navy',
    textAlign: 'center',
  },
  progressName: {
    fontSize: 12,
    color: 'gray',
    textAlign: 'center',
    marginTop: 2,
  },
});
