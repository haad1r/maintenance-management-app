import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { User, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Conversation, Message, MessagePage, Thread, ThreadSummary } from '@shared/contracts/message';
import type { PersonRef } from '@shared/contracts/people';
import { api, messageOf, refreshUnreadMessages, useMe } from '../../api';
import { Avatar } from '../../ui/display';
import { personItem, type PickSource } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { useVisible } from '../../ui/writing';

// Every key starts with the collection, so a live change reaches them all.
export const useConversations = () => useQuery({ queryKey: ['conversations', 'list'], queryFn: () => api<{ items: Conversation[] }>('/conversations').then((a) => a.items) });
export const useConversation = (id: string | undefined) => useQuery({ queryKey: ['conversations', 'one', id], queryFn: () => api<Conversation>(`/conversations/${id}`), enabled: id !== undefined });
export const useThreads = () => useQuery({ queryKey: ['conversations', 'threads'], queryFn: () => api<{ items: ThreadSummary[] }>('/threads').then((a) => a.items) });
export const useThread = (id: string) => useQuery({ queryKey: ['conversations', 'thread', id], queryFn: () => api<Thread>(`/messages/${id}/thread`) });
const peopleQuery = { queryKey: ['people', 'to-write-to'], queryFn: () => api<{ items: PersonRef[] }>('/conversations/people').then((a) => a.items) };
export const usePeople = () => useQuery(peopleQuery);

/** Chooses among these people only. */
const among = (key: string, load: () => Promise<PersonRef[]>): PickSource => ({
  key: `choices:${key}`,
  icon: User,
  load: async (q) => ({ items: (await load()).filter((p) => p.name.toLowerCase().includes(q.toLowerCase())).map(personItem), more: false }),
  // Only filters look things up by id, and this is not used for those.
  get: async (id) => ({ id, name: '' }),
});
export const othersIn = (people: PersonRef[], me: string) => among(`in:${people.map((p) => p.id).join()}`, async () => people.filter((p) => p.id !== me));
export const peopleToAdd = (client: QueryClient, except: string[] = []) => among(`write-to:${except.join()}`, async () => (await client.fetchQuery({ ...peopleQuery, staleTime: 10_000 })).filter((p) => !except.includes(p.id)));

/** The messages of a conversation from the newest back to the oldest one asked for. */
export function useMessages(id: string, target: number | null) {
  const client = useQueryClient();
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const key = ['conversations', 'messages', id];
  const load = (query: string) => api<MessagePage>(`/conversations/${id}/messages${query}`);
  const list = useQuery({
    queryKey: key,
    queryFn: async () => {
      const oldest = client.getQueryData<MessagePage>(key)?.items[0]?.seq;
      const page = await load(oldest === undefined ? '' : `?since=${oldest}`);
      // Older ones can have been added while this was on its way.
      const now = client.getQueryData<MessagePage>(key);
      const earlier = oldest === undefined ? [] : (now?.items.filter((m) => m.seq < oldest) ?? []);
      return earlier.length ? { items: [...earlier, ...page.items], more: now!.more } : page;
    },
  });
  const oldest = list.data?.items[0]?.seq;
  const add = async (query: string) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const page = await load(query);
      client.setQueryData<MessagePage>(key, (old) => {
        const have = old?.items ?? [];
        return { items: [...page.items.filter((m) => !have.length || m.seq < have[0]!.seq), ...have], more: page.more };
      });
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };
  const more = list.data?.more ?? false;
  // Opened from a search, so everything back to that message is needed.
  useEffect(() => {
    if (target !== null && more && oldest !== undefined && oldest > target) void add(`?since=${target}`);
  }, [target, more, oldest === undefined]);
  return { list, more, loading, loadOlder: () => void (more && oldest !== undefined && add(`?before=${oldest}`)) };
}

/** Tells the server what has been seen, while this window can be seen. */
export function useMarkRead(path: string, newest: number | undefined, wanted = true) {
  const client = useQueryClient();
  const visible = useVisible();
  useEffect(() => {
    if (!wanted || !visible || newest === undefined) return;
    api(`${path}/read`, { method: 'POST', body: { seq: newest } })
      .then(() => refreshUnreadMessages(client))
      .catch(() => {}); // Still unread, so the next visit tries again.
  }, [client, path, newest, visible, wanted]);
}

export function ConversationAvatar({ conversation: c, size }: { conversation: Conversation; size: number }) {
  const me = useMe().user.id;
  if (c.kind === 'team') return <Avatar name={c.name} src={null} size={size} colour={c.colour ?? 'blue'} />;
  const other = c.kind === 'direct' ? c.people.find((p) => p.id !== me) : null;
  if (other) return <Avatar name={other.name} src={other.avatarUrl} size={size} />;
  return <span aria-hidden style={{ width: size, height: size }} className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#cbd8eb] text-white"><Users size={size * 0.55} fill="currentColor" /></span>;
}

/** What someone joined, for the notice saying so. */
export function useJoined() {
  const { organization } = useMe();
  return (kind: Conversation['kind']) => (kind === 'all' ? organization.name : kind === 'team' ? 'the team' : 'the conversation');
}
export const textOf = (m: Pick<Message, 'body' | 'files' | 'deleted'>) => m.deleted ? 'This message was deleted.' : m.body || (m.files.length === 1 ? 'Sent a file' : `Sent ${m.files.length} files`);
