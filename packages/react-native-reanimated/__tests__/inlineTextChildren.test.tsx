import { render, screen } from '@testing-library/react-native';
import type { ComponentType } from 'react';
import { Text } from 'react-native';

import type { SharedValue } from '../src';
import { createAnimatedComponent, makeMutable } from '../src';
import * as mappers from '../src/mappers';

const AnimatedText = createAnimatedComponent(Text) as unknown as ComponentType<{
  testID?: string;
  children: SharedValue<string>;
  animatedProps?: { children?: string };
}>;

describe('a shared value as the child of an animated Text', () => {
  test('a re-render keeps the first-render text', () => {
    const text = makeMutable('inline');
    const { rerender } = render(<AnimatedText testID="a">{text}</AnimatedText>);
    text.value = 'changed';

    rerender(<AnimatedText testID="b">{text}</AnimatedText>);

    expect(screen.getByTestId('b').props.children).toBe('inline');
  });

  test('plain animatedProps children render their current value', () => {
    const text = makeMutable('inline');
    const { rerender } = render(
      <AnimatedText testID="text" animatedProps={{ children: 'first' }}>
        {text}
      </AnimatedText>
    );
    expect(screen.getByTestId('text').props.children).toBe('first');

    rerender(
      <AnimatedText testID="text" animatedProps={{ children: 'second' }}>
        {text}
      </AnimatedText>
    );

    expect(screen.getByTestId('text').props.children).toBe('second');
  });

  test('plain animatedProps children set to undefined keep the first-render text', () => {
    const text = makeMutable('inline');
    const { rerender } = render(
      <AnimatedText testID="text">{text}</AnimatedText>
    );

    rerender(
      <AnimatedText testID="text" animatedProps={{ children: undefined }}>
        {text}
      </AnimatedText>
    );

    expect(screen.getByTestId('text').props.children).toBe('inline');
  });

  test('the shared value drives the text only without plain animatedProps children', () => {
    const startMapper = jest.spyOn(mappers, 'startMapper');
    const text = makeMutable('inline');
    const { rerender } = render(
      <AnimatedText testID="text" animatedProps={{ children: 'first' }}>
        {text}
      </AnimatedText>
    );
    expect(startMapper).not.toHaveBeenCalled();

    rerender(<AnimatedText testID="text">{text}</AnimatedText>);

    expect(screen.getByTestId('text').props.children).toBe('inline');
    expect(startMapper).toHaveBeenCalledTimes(1);
    startMapper.mockRestore();
  });
});
