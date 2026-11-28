import type { Rule } from '../library';
import { defaultRule, describeSmart, FIELDS, hasValue, OPS, parseWhole, ruleProblem, ruleText, withOp } from '../smart-words';

describe('smart playlist words', () => {
  test('every field has a default rule that is valid as it stands, except text that must be typed', () => {
    for (const [f] of FIELDS) {
      const r = defaultRule(f);
      expect(OPS[f].map(o => o[0])).toContain(r.op);
      if (['genre', 'artist', 'album', 'title', 'folder'].includes(f)) expect(ruleProblem(r)).toMatch(/Type what/);
      else if (f === 'playlist') expect(ruleProblem(r)).toMatch(/Pick a playlist/);
      else expect(ruleProblem(r)).toBeNull();
    }
  });

  test('rules read as plain sentences', () => {
    expect(ruleText({ field: 'plays', op: 'atLeast', value: 1 })).toBe('Played at least 1 time');
    expect(ruleText({ field: 'rating', op: 'atMost', value: 2 })).toBe('Rated at most 2 stars');
    expect(ruleText({ field: 'played', op: 'never', value: 30 })).toBe('Never played');
    expect(ruleText({ field: 'played', op: 'notWithinDays', value: 90 })).toBe('Not played in the last 90 days');
    expect(ruleText({ field: 'genre', op: 'is', value: 'Jazz' })).toBe('Genre is “Jazz”');
    expect(describeSmart({ id: '', name: 'x', match: 'any', rules: [{ field: 'year', op: 'atLeast', value: 1990 }, { field: 'added', op: 'withinDays', value: 7 }], limit: 25, sort: 'title' }))
      .toBe('Year is at least 1990, or Added in the last 7 days · up to 25 songs');
    expect(describeSmart({ id: '', name: 'x', match: 'all', rules: [], limit: null, sort: 'title' })).toBe('Every song');
  });

  test('bad numbers are caught before saving', () => {
    const r = (value: number): Rule => ({ field: 'rating', op: 'atLeast', value });
    expect(ruleProblem(r(NaN))).toBe('Use a whole number.');
    expect(ruleProblem(r(2.5))).toBe('Use a whole number.');
    expect(ruleProblem(r(-1))).toBe('Use a whole number.');
    expect(ruleProblem(r(6))).toMatch(/0 to 5/);
    expect(ruleProblem({ field: 'added', op: 'withinDays', value: 0 })).toMatch(/at least 1 day/);
    expect(ruleProblem({ field: 'artist', op: 'contains', value: '  ' })).toMatch(/Type what the artist should contain/);
  });

  test('"never played" needs no number; changing the comparison keeps the value', () => {
    const r: Rule = { field: 'played', op: 'never', value: 30 };
    expect(hasValue(r)).toBe(false);
    const w = withOp(r, 'withinDays');
    expect(hasValue(w)).toBe(true);
    expect(w).toEqual({ field: 'played', op: 'withinDays', value: 30 });
  });
});

test('number boxes take Arabic-Indic and Persian digits and group marks, and refuse anything else', () => {
  expect(parseWhole('')).toBeNull();
  expect(parseWhole('  ')).toBeNull();
  expect(parseWhole('30')).toBe(30);
  expect(parseWhole('1,000')).toBe(1000);
  expect(parseWhole(String.fromCharCode(0x0663, 0x0660))).toBe(30);
  expect(parseWhole(String.fromCharCode(0x06F1, 0x06F2))).toBe(12);
  expect(parseWhole('1.5')).toBeNaN();
  expect(parseWhole('ten')).toBeNaN();
  expect(parseWhole('-3')).toBeNaN();
});
