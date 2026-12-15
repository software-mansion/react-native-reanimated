import { useEffect, useState } from 'react';
import { Button, StyleSheet, View } from 'react-native';
import { scheduleOnUI } from 'react-native-worklets';

declare global {
  var __startProfiling: (meanHzFreq?: number) => void;
  var __stopProfiling: () => string;
}

const RN_RUNTIME_MEAN_HZ_FREQ = 100;
const UI_RUNTIME_MEAN_HZ_FREQ = 1200;

export default function HermesSamplingProfilerExample() {
  const [isProfilingMain, setIsProfilingMain] = useState(false);
  const [isProfilingUI, setIsProfilingUI] = useState(false);

  const handleStartMainProfiling = () => {
    if (isProfilingMain) return;
    setIsProfilingMain(true);
    globalThis.__startProfiling(RN_RUNTIME_MEAN_HZ_FREQ);
  };

  const handleStopMainProfiling = () => {
    if (!isProfilingMain) return;
    setIsProfilingMain(false);
    const path = globalThis.__stopProfiling();
    console.log(path);
  };

  const handleStartUIProfiling = () => {
    if (isProfilingUI) return;
    setIsProfilingUI(true);
    scheduleOnUI(() => {
      globalThis.__startProfiling(UI_RUNTIME_MEAN_HZ_FREQ);
    });
  };

  const handleStopUIProfiling = () => {
    if (!isProfilingUI) return;
    setIsProfilingUI(false);
    scheduleOnUI(() => {
      const path = globalThis.__stopProfiling();
      console.log(path);
    });
  };

  useEffect(() => {
    const id = setInterval(function sleepOnJSThread() {
      const start = performance.now();
      while (performance.now() - start < 100) {
        // do nothing
      }
    }, 300);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      scheduleOnUI(function sleepOnUIThread() {
        const start = performance.now();
        while (performance.now() - start < 100) {
          // do nothing
        }
      });
    }, 300);
    return () => clearInterval(id);
  }, []);

  return (
    <View style={styles.container}>
      <Button
        title="Start Main Runtime profiling"
        onPress={handleStartMainProfiling}
        disabled={isProfilingMain}
      />
      <Button
        title="Stop Main Runtime profiling"
        onPress={handleStopMainProfiling}
        disabled={!isProfilingMain}
      />
      <Button
        title="Start UI runtime profiling"
        onPress={handleStartUIProfiling}
        disabled={isProfilingUI}
      />
      <Button
        title="Stop UI runtime profiling"
        onPress={handleStopUIProfiling}
        disabled={!isProfilingUI}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
  },
});
