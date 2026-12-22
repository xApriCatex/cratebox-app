// Browser preview versions: the backup downloads, and restore uses the browser's file chooser.
import { AppError } from './error-words';
export async function shareText(text: string, name: string, mimeType: string, allowed: () => boolean = () => true): Promise<boolean> {
  if (!allowed()) return false;
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Nothing is left behind in the browser. */
export function sweepShares() {}

const CANT_READ = "Couldn't read that file. Pick the backup file again, or copy it somewhere else first.";

export async function pickText(): Promise<string | null> {
  // Ends on every outcome (43ce): picked, Cancel (oncancel), or a file the browser couldn't read.
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) { resolve(null); return; }
      f.text().then(resolve, () => reject(new AppError(CANT_READ)));
    };
    input.click();
  });
}
