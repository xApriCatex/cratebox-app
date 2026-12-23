import { blank, checkData, cleanSettings } from '../model';
import { ASK_AT, notePlay } from '../rate';

test('43fx: the first ask is in reach of the first evening, not at a rare milestone', () => {
  expect(ASK_AT).toEqual([2, 150]);
});

test('the first play this version counts writes down what the older version may have asked (at 25 and 150)', () => {
  const written = (before: number) => { const n: number[] = []; notePlay(before, blank().settings, u => n.push(u)); return n; };
  expect([0, 24, 25, 149, 150].map(written)).toEqual([[0], [0], [1], [1], [2]]);
});

test('once written it is never worked out again; a phone too full to write it does not stop the music', () => {
  const save = jest.fn();
  notePlay(500, { ...blank().settings, rateAsked: 0 }, save);
  expect(save).not.toHaveBeenCalled();
  expect(() => notePlay(1, blank().settings, () => { throw new Error('full'); })).not.toThrow();
});

test('the mark survives a restart; a damaged one is left out without calling the library damaged', () => {
  expect(cleanSettings({ rateAsked: 1 }).rateAsked).toBe(1);
  for (const bad of ['1', -1, 1.5, null, NaN]) expect('rateAsked' in cleanSettings({ rateAsked: bad })).toBe(false);
  expect(checkData({ settings: { rateAsked: 'x' } }).bad).toBe(0);
});
