// Addresses iOS opens Cratebox with, before the router reads them as a page of the app. A song opened from another app or
// the Files app arrives as file:///…/My%20Song.mp3: up to 1.1.1 that ended on "Page not found".
import { openedElsewhere } from '@/components/opened';

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (!/^file:/i.test(path)) return path;
  openedElsewhere(path);
  return '/';
}
