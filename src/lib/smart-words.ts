// Smart playlist rules in plain words, for the editor and the smart playlist's own page.
import type { Rule, Smart, SmartSort } from './library';
import { DAYS_MAX } from './model';

export type Field = Rule['field'];

/** Grouped the way people think of them: what the song is, then how you've treated it. */
export const FIELDS: readonly (readonly [Field, string])[] = [
  ['genre', 'Genre'], ['artist', 'Artist'], ['album', 'Album'], ['title', 'Song name'], ['year', 'Year'], ['length', 'Length'],
  ['format', 'File type'], ['folder', 'Folder'],
  ['rating', 'Rating'], ['plays', 'Play count'], ['played', 'Last played'], ['skips', 'Skip count'], ['skipped', 'Last skipped'],
  ['added', 'Date added'], ['playlist', 'Playlist'],
];

const TEXT_OPS = [['contains', 'contains'], ['is', 'is'], ['startsWith', 'starts with'], ['notContains', 'does not contain'], ['isNot', 'is not']] as const;
const NUM_OPS = [['atLeast', 'is at least'], ['atMost', 'is at most'], ['is', 'is']] as const;
const WHEN_OPS = [['never', 'never'], ['withinDays', 'in the last'], ['notWithinDays', 'not in the last']] as const;

export const OPS: Record<Field, readonly (readonly [string, string])[]> = {
  title: TEXT_OPS, genre: TEXT_OPS, artist: TEXT_OPS, album: TEXT_OPS, folder: TEXT_OPS,
  format: [['is', 'is'], ['isNot', 'is not']],
  year: NUM_OPS, plays: NUM_OPS, rating: NUM_OPS, skips: NUM_OPS,
  length: [['atLeast', 'is at least'], ['atMost', 'is at most']],
  played: WHEN_OPS, skipped: WHEN_OPS,
  added: [['withinDays', 'in the last'], ['notWithinDays', 'not in the last']],
  playlist: [['in', 'is'], ['notIn', 'is not']],
};

/** The orders a smart playlist can play in; with a limit, also which songs are picked first. */
export const SORTS: readonly (readonly [SmartSort, string])[] = [
  ['title', 'Song name A–Z'], ['artist', 'Artist, then album'], ['added', 'Most recently added'], ['plays', 'Most played'],
  ['leastPlays', 'Least played'], ['recentPlayed', 'Most recently played'], ['leastRecent', 'Least recently played'],
  ['rating', 'Highest rated'], ['random', 'Random'],
];
export const sortLabel = (s: SmartSort) => SORTS.find(x => x[0] === s)?.[1] ?? s;

/** A fresh rule for a field, with a value that makes sense on its own (`firstList`: the list a Playlist rule starts on). */
export function defaultRule(field: Field, firstList = ''): Rule {
  switch (field) {
    case 'title': case 'genre': case 'artist': case 'album': case 'folder': return { field, op: 'contains', value: '' };
    case 'format': return { field, op: 'is', value: 'flac' };
    case 'year': return { field, op: 'atLeast', value: 2000 };
    case 'plays': return { field, op: 'atLeast', value: 5 };
    case 'skips': return { field, op: 'atLeast', value: 3 };
    case 'rating': return { field, op: 'atLeast', value: 4 };
    case 'length': return { field, op: 'atMost', value: 6 };
    case 'played': return { field, op: 'never', value: 30 };
    case 'skipped': return { field, op: 'withinDays', value: 30 };
    case 'added': return { field, op: 'withinDays', value: 30 };
    case 'playlist': return { field, op: 'notIn', value: firstList };
  }
}

/** Changes the comparison, keeping the value. */
export function withOp(r: Rule, op: string): Rule {
  return { ...r, op } as Rule;
}

/** True when the rule's value needs typing or picking (a "never played" rule has none). */
export const hasValue = (r: Rule) => !((r.field === 'played' || r.field === 'skipped') && r.op === 'never');
export const isText = (r: Rule) => r.field === 'genre' || r.field === 'artist' || r.field === 'album' || r.field === 'title' || r.field === 'folder' || r.field === 'format';
export const unit = (r: Rule) =>
  (r.field === 'played' || r.field === 'added' || r.field === 'skipped' ? 'days' : r.field === 'rating' ? 'stars' : r.field === 'length' ? 'minutes' : '');

/** Looks up a list's name for a Playlist rule; a list that has since been deleted reads as such. */
export type ListName = (id: string) => string | undefined;

export function ruleText(r: Rule, listName: ListName = () => undefined): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const cmp = (op: string) => (op === 'atLeast' ? 'at least ' : op === 'atMost' ? 'at most ' : '');
  switch (r.field) {
    case 'title': case 'genre': case 'artist': case 'album': case 'folder': case 'format':
      return `${FIELDS.find(f => f[0] === r.field)![1]} ${OPS[r.field].find(o => o[0] === r.op)![1]} “${r.value}”`;
    case 'year': return `Year is ${cmp(r.op)}${r.value}`;
    case 'plays': return `Played ${cmp(r.op)}${plural(r.value, 'time', 'times')}`;
    case 'skips': return `Skipped ${cmp(r.op)}${plural(r.value, 'time', 'times')}`;
    case 'rating': return r.op === 'is' && r.value === 0 ? 'Not rated' : `Rated ${cmp(r.op)}${plural(r.value, 'star', 'stars')}`;
    case 'length': return `${r.op === 'atLeast' ? 'At least' : 'At most'} ${plural(r.value, 'minute', 'minutes')} long`;
    case 'played': case 'skipped': {
      const verb = r.field === 'played' ? 'played' : 'skipped';
      if (r.op === 'never') return `Never ${verb}`;
      return `${r.op === 'withinDays' ? verb[0].toUpperCase() + verb.slice(1) : `Not ${verb}`} in the last ${plural(r.value, 'day', 'days')}`;
    }
    case 'added': return `${r.op === 'withinDays' ? 'Added' : 'Not added'} in the last ${plural(r.value, 'day', 'days')}`;
    case 'playlist': {
      const name = listName(r.value);
      return name === undefined ? `${r.op === 'in' ? 'On' : 'Not on'} a list that was deleted` : `${r.op === 'in' ? 'On' : 'Not on'} “${name}”`;
    }
  }
}

export function describeSmart(s: Smart, listName?: ListName): string {
  const rules = s.rules.map(r => ruleText(r, listName));
  const body = rules.length ? rules.join(s.match === 'all' ? ', and ' : ', or ') : 'Every song';
  if (!s.limit) return body;
  const what = s.limitBy === 'minutes' ? `${s.limit} minutes` : `${s.limit} songs`;
  return `${body} · up to ${what}${s.sort === 'title' || s.sort === 'artist' ? '' : `, ${sortLabel(s.sort).toLowerCase()} first`}`;
}

/**
 * A number typed in a box: Arabic-Indic and Persian digits count, as do group marks ("1,000", "1 000"); empty is null and
 * anything else is NaN, so "1.5" or "ten" is never quietly taken as something else.
 */
export function parseWhole(text: string): number | null {
  const t = text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\s,٬  ']/g, '');
  if (!t) return null;
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

const NAMES: Partial<Record<Field, string>> = { title: 'song name', folder: 'folder', format: 'file type' };

/** What's wrong with a rule before it can be saved, or null. */
export function ruleProblem(r: Rule): string | null {
  if (r.field === 'playlist') return r.value ? null : 'Pick a playlist.';
  if (isText(r)) {
    const what = NAMES[r.field] ?? r.field;
    return String(r.value).trim() ? null : `Type what the ${what} should ${r.op === 'is' || r.op === 'isNot' ? 'be' : r.op === 'startsWith' ? 'start with' : 'contain'}.`;
  }
  if (!hasValue(r)) return null;
  const v = r.value as number;
  if (!Number.isFinite(v) || v < 0 || Math.round(v) !== v) return 'Use a whole number.';
  if (r.field === 'rating' && v > 5) return 'Ratings go from 0 to 5 stars.';
  const days = r.field === 'played' || r.field === 'added' || r.field === 'skipped';
  if (days && v < 1) return 'Use at least 1 day.';
  // The same limits the saved records are checked against, so a rule that saves also opens again.
  if (days && v > DAYS_MAX) return `Use at most ${DAYS_MAX.toLocaleString('en')} days (100 years).`;
  if (r.field === 'year' && v > 9999) return 'Use a year up to 9999.';
  if (r.field === 'length' && v > 6000) return 'Use at most 6,000 minutes.';
  if ((r.field === 'plays' || r.field === 'skips') && v > 1e9) return 'Use a smaller number.';
  return null;
}
