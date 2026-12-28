import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { Button, Input, Select } from '../../src/web/ui/controls';
import { Dialog, Menu } from '../../src/web/ui/overlays';
import { Avatar } from '../../src/web/ui/display';
import { renderRoutes } from '../helpers/web';

const show = (element: React.ReactElement) => renderRoutes([{ path: '*', element }]);

test('a pending button ignores clicks and says it is busy', async () => {
  const onClick = vi.fn();
  const { user } = show(<Button pending onClick={onClick}>Create</Button>);
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(onClick).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Create' })).toHaveAttribute('aria-busy', 'true');
});

test('a menu works by keyboard alone, and Escape returns focus', async () => {
  const onEdit = vi.fn();
  const { user } = show(<Menu label="More" items={[{ label: 'Copy', onSelect: () => {} }, { label: 'Edit', onSelect: onEdit }]} trigger={<button type="button">More</button>} />);
  await user.tab();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('menuitem', { name: 'Copy' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: 'More' })).toHaveFocus();
  await user.keyboard('{Enter}{ArrowDown}{Enter}');
  expect(onEdit).toHaveBeenCalledOnce();
});

test('a select is chosen by keyboard', async () => {
  function Demo() {
    const [v, set] = useState('low');
    return <Select label="Priority" value={v} onChange={set} options={[{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }]} />;
  }
  const { user } = show(<Demo />);
  await user.tab();
  expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveFocus();
  await user.keyboard('{Enter}{ArrowDown}{Enter}');
  expect(screen.getByRole('combobox', { name: 'Priority' })).toHaveTextContent('High');
});

test('a dialog holds focus, closes on Escape and returns focus', async () => {
  function Demo() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Delete location?">
          <button type="button">Delete</button>
        </Dialog>
      </>
    );
  }
  const { user } = show(<Demo />);
  await user.tab();
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog', { name: 'Delete location?' });
  for (let i = 0; i < 4; i++) {
    await user.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  }
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
});

test('a dialog opened from a menu returns focus to the menu button', async () => {
  function Demo() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Menu label="More" items={[{ label: 'Delete', onSelect: () => setOpen(true) }]} trigger={<button type="button">More</button>} />
        <Dialog open={open} onClose={() => setOpen(false)} title="Delete location?" />
      </>
    );
  }
  const { user } = show(<Demo />);
  await user.tab();
  await user.keyboard('{Enter}{Enter}');
  await screen.findByRole('dialog', { name: 'Delete location?' });
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.getByRole('button', { name: 'More' })).toHaveFocus());
});

test('an avatar without a picture shows initials', () => {
  show(<Avatar name="ada b. lovelace" src={null} />);
  expect(screen.getByText('AL')).toBeInTheDocument();
});

test('a password can be shown while it is typed, and hidden again', async () => {
  const user = userEvent.setup();
  render(<Input label="Password" type="password" value="secret word" onChange={() => {}} />);
  const box = screen.getByLabelText('Password');
  expect(box).toHaveAttribute('type', 'password');
  await user.click(screen.getByRole('button', { name: 'Show password' }));
  expect(box).toHaveAttribute('type', 'text');
  expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: 'Hide password' }));
  expect(box).toHaveAttribute('type', 'password');
});
