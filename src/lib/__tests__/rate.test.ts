import { blank, checkData, cleanSettings } from '../model';
import type { Track } from '../library';
import { ASK_AT, writeDownAsks } from '../rate';

test('43fx: the first ask is in reach of the first evening, not at a rare milestone', () => {
  expect(ASK_AT).toEqual([2, 150]);
});

const library = (plays: number, rateAsked?: number) => ({ ...blank(), tracks: [{ plays } as Track], settings: { ...blank().settings, rateAsked } });

test('what the older version may have asked (at 25 and 150) is worked out from the plays', () => {
  const written = (plays: number) => { const n: number[] = []; writeDownAsks(library(plays), (_, u) => n.push(u)); return n; };
  expect([0, 24, 25, 149, 150].map(written)).toEqual([[0], [0], [1], [1], [2]]);
});

test('once written it is never worked out again; a phone too full to write it changes nothing', () => {
  const save = jest.fn();
  writeDownAsks(library(500, 0), save);
  expect(save).not.toHaveBeenCalled();
  expect(() => writeDownAsks(library(1), () => { throw new Error('full'); })).not.toThrow();
});

test('the mark survives a restart; a damaged one is left out without calling the library damaged', () => {
  expect(cleanSettings({ rateAsked: 1 }).rateAsked).toBe(1);
  for (const bad of ['1', -1, 1.5, null, NaN]) expect('rateAsked' in cleanSettings({ rateAsked: bad })).toBe(false);
  expect(checkData({ settings: { rateAsked: 'x' } }).bad).toBe(0);
});
