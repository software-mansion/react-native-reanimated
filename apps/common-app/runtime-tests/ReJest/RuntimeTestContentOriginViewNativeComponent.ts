import type { HostComponent, ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

// oxlint-disable-next-line typescript/no-empty-object-type
interface NativeProps extends ViewProps {}

/** Moves its children down natively by the offset that it keeps in its state. */
export default codegenNativeComponent<NativeProps>(
  'RuntimeTestContentOriginView'
) as HostComponent<NativeProps>;
