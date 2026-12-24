import { noteTrouble } from '@/lib/rate';

import { onePerLabel } from './menu-items';

export function confirm(title: string, message: string, _ok: string): Promise<boolean> {
  noteTrouble();
  return Promise.resolve(window.confirm(`${title}\n\n${message}`));
}

export function notify(title: string, message: string) {
  noteTrouble();
  window.alert(`${title}\n\n${message}`);
}

/** `replaces`: a screen's own item that takes the place of the general one with the same words. */
export type MenuItem = { label: string; run: () => void; danger?: boolean; replaces?: boolean };

/** Browser preview: a numbered list in a prompt stands in for the action sheet. */
export function menu(title: string, all: MenuItem[]) {
  noteTrouble();
  const items = onePerLabel(all);
  const pick = window.prompt(`${title}\n\n${items.map((m, i) => `${i + 1}. ${m.label}`).join('\n')}\n\nType a number:`);
  const i = Number(pick) - 1;
  if (Number.isInteger(i) && items[i]) items[i].run();
}

export function ask(title: string, message: string, _ok: string, value = ''): Promise<string | null> {
  noteTrouble();
  return Promise.resolve(window.prompt(`${title}\n\n${message}`, value));
}
