export const { getViewProp } = require('react-native-reanimated/src/core') as {
  getViewProp: <T>(
    viewTag: number,
    propName: string,
    component?: unknown
  ) => Promise<T>;
};
