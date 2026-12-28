import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MailWarning } from 'lucide-react';
import { Link } from 'react-router';
import type { EmailProblem } from '@shared/contracts/people';
import { api, useCan } from '../api';
import { useToast } from '../ui/toast';

/** How often those in charge are told again, while emails keep failing. */
const EVERY = 60_000;

export const emailProblemKey = ['email-problem'] as const;

/** Whether emails are failing now. Only those who look after the organization may know. */
export function useEmailProblem(): EmailProblem | null {
  const allowed = useCan('org.manage');
  const { data } = useQuery({
    queryKey: emailProblemKey,
    queryFn: () => api<{ problem: EmailProblem | null }>('/emails/problem'),
    enabled: allowed,
    refetchInterval: EVERY,
  });
  return allowed ? (data?.problem ?? null) : null;
}

/** A bar over every page while emails are not going out, so it is noticed before anyone waits for one. */
export function EmailProblemBar() {
  const problem = useEmailProblem();
  if (!problem) return null;
  return (
    <div role="alert" className="flex shrink-0 items-start gap-3 border-b border-danger/30 bg-danger-tint px-4 py-2.5 text-danger print:hidden">
      <MailWarning size={18} aria-hidden className="mt-0.5 shrink-0" />
      <p className="min-w-0 flex-1 wrap-anywhere">
        <strong>Emails are not being sent.</strong>{' '}
        {problem.count > 0 && `${problem.count} ${problem.count === 1 ? 'is' : 'are'} waiting. `}
        {problem.error}
      </p>
      <Link to="/settings/emails" className="shrink-0 font-semibold underline">Open Email Log</Link>
    </div>
  );
}

/**
 * After emails are queued: says they are on their way, or, while emails are failing, that they are not going out yet and why.
 * Only those who may know about the email account are told why.
 */
export function useEmailsQueued(): (done: string) => Promise<void> {
  const allowed = useCan('org.manage');
  const client = useQueryClient();
  const toast = useToast();
  return async (done) => {
    const problem = allowed ? ((await api<{ problem: EmailProblem | null }>('/emails/problem').catch(() => null))?.problem ?? null) : null;
    if (allowed) client.setQueryData(emailProblemKey, { problem });
    if (problem) toast(`Not sent yet: emails are failing. ${problem.error} They will be tried again by themselves.`, 'error');
    else toast(done);
  };
}
