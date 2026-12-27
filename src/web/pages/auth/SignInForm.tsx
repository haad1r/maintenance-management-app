import { type SubmitEvent, useRef, useState } from 'react';
import { api, ApiError, messageOf } from '../../api';
import { Button, Input } from '../../ui/controls';

/** Runs one submission at a time and shows its error. */
export function useSubmit(action: () => Promise<void>) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const onSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const alert = error && <p role="alert" className="rounded bg-danger-tint px-3 py-2 text-danger">{error}</p>;
  return { onSubmit, pending, alert };
}

export function SignInForm({ onDone, email: fixedEmail }: { onDone(): void | Promise<void>; email?: string }) {
  const [email, setEmail] = useState(fixedEmail ?? '');
  const [password, setPassword] = useState('');
  const { onSubmit, pending, alert } = useSubmit(async () => {
    await api('/api/auth/sign-in/email', { body: { email, password } });
    // The password can be right while the person no longer belongs to the organization.
    await api('/api/v1/me').catch((err: unknown) => {
      if (err instanceof ApiError && err.code === 'unauthenticated') throw new ApiError('forbidden', 'Your access has been turned off. Please contact an Administrator.');
    });
    await onDone();
  });
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {alert}
      <Input label="Email" type="email" autoComplete="username" value={email} onChange={setEmail} readOnly={fixedEmail !== undefined} />
      <Input label="Password" type="password" autoComplete="current-password" value={password} onChange={setPassword} />
      <Button type="submit" pending={pending}>Sign In</Button>
    </form>
  );
}
