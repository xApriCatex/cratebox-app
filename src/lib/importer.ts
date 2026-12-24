// The web preview has no music folder: these keep the screens working there and do nothing.
import { useSyncExternalStore } from 'react';

import type { Track } from './library';

type Progress = { busy: boolean; done: number; total: number; error: string | null; checked: boolean; inboxStalled: boolean };
const idle: Progress = { busy: false, done: 0, total: 0, error: null, checked: true, inboxStalled: false };
export const useScanProgress = () => useSyncExternalStore(() => () => {}, () => idle, () => idle);
export const scan = async (_fresh = false): Promise<ScanOutcome> => 'ok';
export const tidyCovers = (_after?: ScanOutcome) => {};
export type ScanOutcome = 'ok' | 'failed' | 'unreadable';
export type ImportResult = { picked: number; added: number; files: string[]; listed: number; skipped: string[]; cantPlay: string[]; outcome: ScanOutcome };
const nothing: ImportResult = { picked: 0, added: 0, files: [], listed: 0, skipped: [], cantPlay: [], outcome: 'ok' };
export const listedCount = (_files: readonly string[]) => 0;
export const unplayableOf = (_files: readonly string[]): string[] => [];
export type DeleteOutcome = ScanOutcome | 'changed' | 'retry';
export const importFromFiles = async (_cancelled?: () => boolean): Promise<ImportResult> => nothing;
export const importOpened = async (_uris: readonly string[]): Promise<ImportResult> => nothing;
export type FileVersion = { size: number; mtime: number; digest: string };
export const fileVersion = async (_t: Track): Promise<FileVersion | null> => null;
export const deleteSongFile = async (_t: Track, _seen: FileVersion | null): Promise<DeleteOutcome> => 'ok';
export const watchFolder = (): (() => void) => () => {};
// A cover given as a data: address shows (store screenshots seed the preview that way); anything else has no file here.
export const coverUri = (art: string | null): string | null => (art?.startsWith('data:image/') ? art : null);
export function invalidateScan() {}
