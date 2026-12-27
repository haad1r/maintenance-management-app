import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import { passwordRule, updateProfile } from '@shared/contracts/people';
import { api, ApiError, type Me, messageOf, refresh, useMe } from '../../api';
import { useFormat } from '../../format';
import { Button, Input } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { FilePicker, UploadContext } from '../../ui/pickers/FilePicker';
import { useToast } from '../../ui/toast';
import { deviceName } from './device';

const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="flex max-w-3xl flex-col gap-4 rounded border border-line bg-white p-6"><h2 className="text-xl font-semibold">{title}</h2>{children}</section>
);

function About() {
  const { user, role } = useMe();
  const client = useQueryClient();
  const toast = useToast();
  const current: FileRef[] = user.image ? [{ id: user.image, name: 'Picture', type: 'image/*', size: 0, url: `/api/v1/files/${user.image}`, thumbnailUrl: `/api/v1/files/${user.image}/thumbnail` }] : [];
  const [name, setName] = useState(user.name);
  const [picture, setPicture] = useState(current);
  const [uploads, setUploads] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = { name, pictureId: picture[0]?.id ?? null };
    const checked = updateProfile.safeParse(body);
    if (!checked.success) return setErrors({ name: checked.error.issues[0]!.message });
    setPending(true);
    setErrors({});
    try {
      client.setQueryData(['me'], await api<Me>('/me', { method: 'PATCH', body }));
      refresh(client, 'membership');
      toast('Profile saved');
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields : {};
      setErrors(Object.keys(fields).length ? fields : { form: messageOf(err) });
    } finally {
      setPending(false);
    }
  };
  return (
    <Card title="About You">
      <form noValidate onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
        <Input label="Full name" autoComplete="name" value={name} onChange={setName} error={errors.name} />
        <UploadContext value={(by) => setUploads((n) => n + by)}>
          <FilePicker label="Picture" kind="pictures" value={picture} error={errors.pictureId} onChange={(x) => setPicture((old) => (typeof x === 'function' ? x(old) : x).slice(-1))} />
        </UploadContext>
        <p className="text-muted">You sign in as {user.email}. Your role is {role.name}.</p>
        {errors.form && <p role="alert" className="text-danger">{errors.form}</p>}
        <div><Button type="submit" pending={pending} disabled={uploads > 0}>Save</Button></div>
      </form>
    </Card>
  );
}

function Password() {
  const toast = useToast();
  const client = useQueryClient();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const checked = passwordRule.safeParse(newPassword);
    if (!currentPassword || !checked.success) {
      return setErrors({ ...(currentPassword ? {} : { current: 'Enter your current password.' }), ...(checked.success ? {} : { new: checked.error.issues[0]!.message }) });
    }
    setPending(true);
    setErrors({});
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { currentPassword, newPassword, revokeOtherSessions: true } });
      setCurrent('');
      setNew('');
      void client.invalidateQueries({ queryKey: ['sessions'] });
      toast('Password changed. Other devices were signed out.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid') setErrors({ current: 'That is not your current password.' });
      else setErrors({ form: messageOf(err) });
    } finally {
      setPending(false);
    }
  };
  return (
    <Card title="Password">
      <form noValidate onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
        <Input label="Current password" type="password" autoComplete="current-password" value={currentPassword} onChange={setCurrent} error={errors.current} />
        <Input label="New password" type="password" autoComplete="new-password" hint="Use at least 10 characters." value={newPassword} onChange={setNew} error={errors.new} />
        {errors.form && <p role="alert" className="text-danger">{errors.form}</p>}
        <div><Button type="submit" pending={pending}>Change Password</Button></div>
      </form>
    </Card>
  );
}

interface Session {
  id: string;
  token: string;
  userAgent?: string | null;
  updatedAt: string;
}

function Sessions() {
  const client = useQueryClient();
  const toast = useToast();
  const { dateTime } = useFormat();
  const [pending, setPending] = useState(false);
  const { data, error, refetch } = useQuery({
    queryKey: ['sessions'],
    queryFn: async () => {
      const [all, mine] = await Promise.all([api<Session[]>('/api/auth/list-sessions'), api<{ session: Session }>('/api/auth/get-session')]);
      return all.map(({ id, userAgent, updatedAt }) => ({ id, updatedAt, device: deviceName(userAgent ?? ''), here: id === mine.session.id })).sort((a, b) => Number(b.here) - Number(a.here) || b.updatedAt.localeCompare(a.updatedAt));
    },
  });
  const run = async (path: string, after: () => void) => {
    setPending(true);
    try {
      await api(path, { method: 'POST', body: {} });
      after();
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setPending(false);
    }
  };
  return (
    <Card title="Where You Are Signed In">
      {!data ? (error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton rows={2} />) : (
        <ul className="flex flex-col gap-3">
          {data.map((s) => <li key={s.id} className="flex justify-between gap-4 max-md:flex-col max-md:gap-0"><span>{s.device}{s.here && <span className="text-muted"> · This device</span>}</span><span className="text-muted">{dateTime(s.updatedAt)}</span></li>)}
        </ul>
      )}
      <div className="flex gap-3 max-md:flex-wrap">
        {/* Starts again from nothing, so the next person sees none of this one's data. */}
        <Button variant="outline" icon={<LogOut size={16} aria-hidden />} disabled={pending} onClick={() => void run('/api/auth/sign-out', () => window.location.assign('/signin'))}>Sign Out</Button>
        {data && data.length > 1 && (
          <Button variant="text" disabled={pending} onClick={() => void run('/api/auth/revoke-other-sessions', () => {
            void client.invalidateQueries({ queryKey: ['sessions'] });
            toast('Other devices were signed out');
          })}>Sign Out Other Devices</Button>
        )}
      </div>
    </Card>
  );
}

export function Profile() {
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <h1 className="pb-2 text-[32px] leading-10 font-bold">My Profile</h1>
      <About />
      <Password />
      <Sessions />
    </div>
  );
}
