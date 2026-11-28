// QA sweep 2026-11-24 M8: Settings ticks the look actually on screen, so a refunded Pro look is not shown as chosen.
import { shownTheme } from '../../theme';

test('M8: a paid look is the shown one only while Pro is owned', () => {
  expect(shownTheme('moss', true)).toBe('moss');
  expect(shownTheme('moss', false)).toBe('paper');
  expect(shownTheme('paper', false)).toBe('paper');
});
