import { expect, test } from 'vitest';

import { revealHistoryRow } from './live-simulation-navigation.js';

test('reveals History rows with the minimum vertical movement and preserves horizontal scroll', () => {
  const scroll = { scrollTop: 200, scrollLeft: 120 };
  const viewport = { top: 40, bottom: 160 };
  revealHistoryRow(scroll, { top: 70, bottom: 100 }, viewport);
  expect(scroll).toEqual({ scrollTop: 200, scrollLeft: 120 });
  revealHistoryRow(scroll, { top: 155, bottom: 180 }, viewport);
  expect(scroll).toEqual({ scrollTop: 220, scrollLeft: 120 });
  revealHistoryRow(scroll, { top: 30, bottom: 50 }, viewport);
  expect(scroll).toEqual({ scrollTop: 210, scrollLeft: 120 });
});
