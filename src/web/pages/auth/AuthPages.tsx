import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { BRAND_PICTURES } from '@shared/brand';
import { api } from '../../api';
import { Button, Input } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { SignInForm, useSubmit } from './SignInForm';

/** The sign-in pages: the center's building behind a card with its logo. */
function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="relative flex min-h-full items-center justify-center bg-primary-dark bg-cover bg-center p-6 max-md:p-4" style={{ backgroundImage: `url(${BRAND_PICTURES.photo})` }}>
      <div aria-hidden className="absolute inset-0 bg-linear-to-b from-primary-dark/25 to-primary-dark/70" />
      <div className="relative flex w-full max-w-sm flex-col gap-5 rounded-lg border border-line bg-white p-8 shadow-xl max-md:p-5">
        <img src={BRAND_PICTURES.logo} alt="Husseini Islamic Center of Florida" className="mx-auto h-28 w-auto" />
        <h1 className="text-2xl font-bold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** Only pages of this app, never another website. */
const safePath = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : '/');

export function SignIn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  return (
    <Card title="Sign in">
      {params.has('saved') && <p role="status" className="rounded bg-tint px-3 py-2">Your password is saved. Sign in to continue.</p>}
      <SignInForm onDone={() => {
        client.clear();
        void navigate(safePath(params.get('next')), { replace: true });
      }} />
      <Link to="/forgot-password" className="text-primary hover:underline">Forgot your password?</Link>
    </Card>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const { onSubmit, pending, alert } = useSubmit(async () => {
    await api('/api/auth/request-password-reset', { body: { email } });
    setSentTo(email);
  });
  return (
    <Card title="Reset your password">
      {sentTo ? (
        <p role="status">If {sentTo} has an account, an email with a link to set a new password is on its way. The link works for one hour.</p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          {alert}
          <Input label="Email" type="email" autoComplete="username" value={email} onChange={setEmail} />
          <Button type="submit" pending={pending}>Send Link</Button>
        </form>
      )}
      <Link to="/signin" className="text-primary hover:underline">Back to sign in</Link>
    </Card>
  );
}

export function SetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const { onSubmit, pending, alert } = useSubmit(async () => {
    await api('/api/auth/reset-password', { body: { token: params.get('token') ?? '', newPassword: password } });
    await navigate('/signin?saved', { replace: true });
  });
  const [mismatch, setMismatch] = useState(false);
  return (
    <Card title="Choose a password">
      <form className="flex flex-col gap-4" onSubmit={(e) => {
        setMismatch(password !== repeat);
        if (password !== repeat) e.preventDefault();
        else void onSubmit(e);
      }}>
        {mismatch ? <p role="alert" className="rounded bg-danger-tint px-3 py-2 text-danger">The two passwords do not match.</p> : alert}
        <Input label="New password" type="password" autoComplete="new-password" hint="Use at least 10 characters." value={password} onChange={setPassword} />
        <Input label="Repeat password" type="password" autoComplete="new-password" value={repeat} onChange={setRepeat} />
        <Button type="submit" pending={pending}>Save Password</Button>
      </form>
      <Link to="/forgot-password" className="text-primary hover:underline">Get a new link</Link>
    </Card>
  );
}

export function AcceptInvite() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<{ organization: string; email: string; hasAccount: boolean }>(`/invites/${encodeURIComponent(token)}`),
    // Refetching after joining would report the used invitation as expired.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const { onSubmit, pending, alert } = useSubmit(async () => {
    const { email, hasAccount } = invite.data!;
    await api(`/invites/${encodeURIComponent(token)}/accept`, { body: hasAccount ? {} : { name, password } });
    if (hasAccount) return void navigate('/signin', { replace: true });
    await api('/api/auth/sign-in/email', { body: { email, password } });
    client.clear();
    await navigate('/', { replace: true });
  });
  if (invite.error) return <Card title="Invitation"><ErrorState error={invite.error} /></Card>;
  if (!invite.data) return <Card title="Invitation"><Skeleton rows={2} /></Card>;
  const { organization, email, hasAccount } = invite.data;
  return (
    <Card title={`Join ${organization}`}>
      <p>{hasAccount ? `${email} already has an account. Join, then sign in with your usual password.` : `You were invited as ${email}.`}</p>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {alert}
        {!hasAccount && (
          <>
            <Input label="Your name" autoComplete="name" value={name} onChange={setName} />
            <Input label="Choose a password" type="password" autoComplete="new-password" hint="Use at least 10 characters." value={password} onChange={setPassword} />
          </>
        )}
        <Button type="submit" pending={pending}>Join</Button>
      </form>
    </Card>
  );
}
