import { runOnUIBlocking } from '../utils/runOnUIBlocking';

export class WindowDimensionsMocker {
  public async unmockWindowDimensions() {
    await runOnUIBlocking(() => {
      'worklet';
      if (global.originalLayoutAnimationsManager) {
        global.LayoutAnimationsManager = global.originalLayoutAnimationsManager;
      }
    });
  }

  public async mockWindowDimensions() {
    await runOnUIBlocking(() => {
      'worklet';
      const originalLayoutAnimationsManager = global.LayoutAnimationsManager;

      global.originalLayoutAnimationsManager = originalLayoutAnimationsManager;
      global.LayoutAnimationsManager = {
        ...originalLayoutAnimationsManager,
        start: (tag, type, values, config) =>
          originalLayoutAnimationsManager.start(
            tag,
            type,
            { ...values, windowHeight: 852, windowWidth: 393 },
            config
          ),
      };
    });
  }
}
