'use strict';
import type { ColorValue, ViewStyle } from 'react-native';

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
type LinearGradientValue = Extract<
  BackgroundImageValue,
  { type: 'linear-gradient' }
>;
type RadialGradientValue = Extract<
  BackgroundImageValue,
  { type: 'radial-gradient' }
>;

// TODO: Use Extract when all supported React Native versions include conic gradients.
type ConicGradientValue = {
  type: 'conic-gradient';
  from?: string;
  position?: RadialGradientValue['position'];
  colorStops: ReadonlyArray<
    | { color: ColorValue; positions?: readonly string[] }
    | { color?: null; positions: readonly [string] }
  >;
};

// TODO: Use Extract when all supported React Native versions include URL images.
type URLImageValue = {
  type: 'url';
  uri: string | number;
};

type ImageValue = BackgroundImageValue | ConicGradientValue | URLImageValue;
type GradientValue = Extract<ImageValue, { colorStops: unknown }>;

const DEFAULT_POSITION = { top: '50%', left: '50%' } as const;

type WebImageValue = ImageValue | { type: 'url'; uri: { uri: string } };

export const processBackgroundImageWeb: ValueProcessor<
  string | readonly WebImageValue[]
> = (value) => {
  if (typeof value === 'string') {
    return value;
  }

  return value.map(processImage).join(', ');
};

function processImage(image: WebImageValue): string {
  if (image.type !== 'url') {
    return processGradient(image);
  }
  const uri = typeof image.uri === 'object' ? image.uri?.uri : image.uri;
  return typeof uri === 'string' ? `url("${escapeCSSString(uri)}")` : 'none';
}

function processGradient(gradient: GradientValue): string {
  switch (gradient.type) {
    case 'linear-gradient':
      return processLinearGradient(gradient);
    case 'radial-gradient':
      return processRadialGradient(gradient);
    case 'conic-gradient':
      return processConicGradient(gradient);
  }
}

function processLinearGradient({ direction, colorStops }: LinearGradientValue) {
  const stops = processColorStops(colorStops, processLengthPositions);
  return `linear-gradient(${direction ?? 'to bottom'}, ${stops})`;
}

function processRadialGradient({
  shape = 'ellipse',
  size = 'farthest-corner',
  position = DEFAULT_POSITION,
  colorStops,
}: RadialGradientValue) {
  const shapeAndSize = processRadialShapeAndSize(shape, size);
  const stops = processColorStops(colorStops, processLengthPositions);
  return `radial-gradient(${shapeAndSize} at ${processGradientPosition(position)}, ${stops})`;
}

function processConicGradient({
  from = '0deg',
  position = DEFAULT_POSITION,
  colorStops,
}: Extract<GradientValue, { type: 'conic-gradient' }>) {
  const stops = processColorStops(colorStops, (positions) =>
    positions.join(' ')
  );
  return `conic-gradient(from ${from} at ${processGradientPosition(position)}, ${stops})`;
}

function processColorStops(
  colorStops: GradientValue['colorStops'],
  processPositions: (positions: readonly (string | number)[]) => string
) {
  return colorStops
    .map(({ color, positions }) => {
      const positionsString = positions ? processPositions(positions) : '';
      if (color == null) {
        return positionsString;
      }
      const processedColor = processColor(color) as string | undefined;
      return [processedColor, positionsString].filter(Boolean).join(' ');
    })
    .join(', ');
}

function processLengthPositions(positions: readonly (string | number)[]) {
  return positions.map((position) => maybeAddSuffix(position, 'px')).join(' ');
}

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

const processGradientPosition = (position: RadialGradientValue['position']) =>
  Object.entries(position)
    .map(([edge, offset]) => `${edge} ${maybeAddSuffix(offset, 'px')}`)
    .join(' ');

const escapeCSSString = (value: string) =>
  value
    .replace(/["\\]/g, '\\$&')
    .replace(/[\n\r\f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `);
