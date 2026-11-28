// APP-CHECKLIST 43dc: a screen that fails to draw shows a plain message with Try again instead of closing the app, and
// the message claims nothing it does not know (it does not promise the library is saved or that nothing was lost).
import { fireEvent, render, screen } from '@testing-library/react-native';
import { readFileSync } from 'fs';
import { join } from 'path';

import { Crash } from '../crash';

test('43dc: the root layout catches a screen that fails to draw', () => {
  const layout = readFileSync(join(__dirname, '../../app/_layout.tsx'), 'utf8');
  expect(layout).toMatch(/export \{ Crash as ErrorBoundary \}/);
});

test('43dc: the crash screen says what happened, offers Try again, and promises nothing', async () => {
  const retry = jest.fn(() => Promise.resolve());
  await render(<Crash error={new Error('boom')} retry={retry} />);
  expect(screen.getByText(/couldn't show this screen/i)).toBeTruthy();
  expect(screen.queryByText(/saved|safe|lost|boom/i)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
});
