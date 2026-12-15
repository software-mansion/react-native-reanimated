/* eslint-disable @typescript-eslint/no-unused-vars */
import { scheduleOnMain } from '..';

function scheduleOnMainTypeTests() {
  // Correct usage - correct usage
  scheduleOnMain((num: number) => {
    console.log(num);
  }, 0);

  // Correct usage - correct usage
  scheduleOnMain((obj: Record<string, unknown>) => console.log(obj), { a: [] });

  scheduleOnMain((num: number) => {
    console.log(num);
    // @ts-expect-error - wrong args type
  }, 'tets');

  // @ts-expect-error - wrong args type
  scheduleOnMain((obj: Record<string, unknown>) => console.log(obj), []);

  // @ts-expect-error - expected no args, but arg is provided
  scheduleOnMain(() => {}, 0);

  // @ts-expect-error - expected args, but arg is not provided
  scheduleOnMain((num: number) => {
    console.log(num);
  });
}
