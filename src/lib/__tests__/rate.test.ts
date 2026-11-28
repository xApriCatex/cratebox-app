import { crossesMilestone } from '../rate';

test('the rating prompt is asked only as total plays cross 25 and 150', () => {
  expect(crossesMilestone(24, 25)).toBe(true);
  expect(crossesMilestone(25, 26)).toBe(false);
  expect(crossesMilestone(0, 1)).toBe(false);
  expect(crossesMilestone(149, 150)).toBe(true);
  expect(crossesMilestone(150, 151)).toBe(false);
});
