'use strict';
import type { ViewStyle } from 'react-native';

import { isNumber, maybeAddSuffix } from '../../../utils';
import type { ValueProcessor } from '../types';
import { processColor } from './colors';

type BackgroundImageStyleValue = NonNullable<
  ViewStyle[Extract<
    keyof ViewStyle,
    'backgroundImage' | 'experimental_backgroundImage'
  >]
>;
type BackgroundImageValue = Exclude<BackgroundImageStyleValue, string>[number];
type RadialGradientValue = Extract<
  BackgroundImageValue,
  { type: 'radial-gradient' }
>;
type ConicGradientValue = {
  from?: string;
  position?: RadialGradientValue['position'];
};

const processColorStops = (
  colorStops: BackgroundImageValue['colorStops'],
  positionSuffix: 'px' | 'deg'
) =>
  colorStops
    .map(({ color, positions }) => {
      const positionsString =
        positions
          ?.map((position) =>
            positionSuffix === 'deg'
              ? processConicStopPosition(position)
              : maybeAddSuffix(position, positionSuffix)
          )
          .join(' ') ?? '';
      if (color == null) {
        return positionsString;
      }
      const processedColor = processColor(color) as string | undefined;
      return [processedColor, positionsString].filter(Boolean).join(' ');
    })
    .join(', ');

const processConicStopPosition = (position: unknown) =>
  position === 0 || position === '0' ? '0deg' : String(position);

const processRadialShapeAndSize = (
  shape: RadialGradientValue['shape'],
  size: RadialGradientValue['size']
) => {
  if (typeof size === 'string') {
    return `${shape} ${size}`;
  }
  if (shape === 'circle' && isNumber(size.x) && isNumber(size.y)) {
    return `circle ${Math.max(size.x, size.y)}px`;
  }
  return `ellipse ${maybeAddSuffix(size.x, 'px')} ${maybeAddSuffix(size.y, 'px')}`;
};

const processRadialPosition = (position: RadialGradientValue['position']) =>
  Object.entries(position)
    .map(([edge, offset]) => `${edge} ${maybeAddSuffix(offset, 'px')}`)
    .join(' ');

const processConicPrelude = ({ from, position }: ConicGradientValue) =>
  [
    from !== undefined ? `from ${from}` : '',
    position !== undefined ? `at ${processRadialPosition(position)}` : '',
  ]
    .filter(Boolean)
    .join(' ');

export const processBackgroundImageWeb: ValueProcessor<
  BackgroundImageStyleValue
> = (value) => {
  if (typeof value === 'string') {
    return value;
  }

  return value
    .map((backgroundImage) => {
      const colorStops = processColorStops(
        backgroundImage.colorStops,
        backgroundImage.type === 'linear-gradient' ||
          backgroundImage.type === 'radial-gradient'
          ? 'px'
          : 'deg'
      );
      if (backgroundImage.type === 'linear-gradient') {
        return `linear-gradient(${backgroundImage.direction ?? 'to bottom'}, ${colorStops})`;
      }
      if (backgroundImage.type === 'radial-gradient') {
        const {
          shape = 'ellipse',
          size = 'farthest-corner',
          position = { top: '50%', left: '50%' },
        } = backgroundImage;
        return `radial-gradient(${processRadialShapeAndSize(shape, size)} at ${processRadialPosition(position)}, ${colorStops})`;
      }
      const prelude = processConicPrelude(backgroundImage);
      return `conic-gradient(${prelude ? `${prelude}, ` : ''}${colorStops})`;
    })
    .join(', ');
};
