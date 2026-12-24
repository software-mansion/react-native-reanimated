export const { getViewProp } =
  require('react-native-reanimated/src/testUtils/getViewProp') as {
    getViewProp: <T>(
      viewTag: number,
      propName: string,
      component?: unknown
    ) => Promise<T>;
  };
