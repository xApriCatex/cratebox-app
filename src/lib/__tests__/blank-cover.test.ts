import fs from 'fs';
import path from 'path';

import { blankCoverIndex, coverSeed } from '../blank-cover';

test('a blank cover never changes for the same name, and capitals or stray spaces do not matter', () => {
  expect(blankCoverIndex(' copper rooms ')).toBe(17);
  expect(blankCoverIndex('Copper Rooms')).toBe(17);
});

test('names spread over all twenty covers', () => {
  const n = Array(20).fill(0);
  for (let i = 0; i < 1200; i++) n[blankCoverIndex(`Title number ${i}`)]++;
  expect(Math.min(...n)).toBeGreaterThan(30);
  expect(Math.max(...n)).toBeLessThan(120);
});

test('all twenty drawn covers are in the app', () => {
  for (let i = 0; i < 20; i++) expect(fs.statSync(path.join(__dirname, '../../../assets/covers', `${i}.jpg`)).size).toBeGreaterThan(2000);
});

test('every song of an album shares its cover; loose songs go by artist, then by their own name', () => {
  expect(coverSeed({ album: 'Copper Rooms', artist: 'A', title: 'x' })).toBe('Copper Rooms');
  expect(coverSeed({ album: null, artist: 'June Akers', title: 'x' })).toBe('June Akers');
  expect(coverSeed({ album: null, artist: null, title: 'Kitchen demo' })).toBe('Kitchen demo');
});
