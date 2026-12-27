import { useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, ChevronLeft, EllipsisVertical, MessageCircleReply, MessagesSquare, Paperclip } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { type Conversation, type Message, sendMessage } from '@shared/contracts/message';
import type { PersonRef } from '@shared/contracts/people';
import { api, ApiError, messageOf, refresh, useMe } from '../../api';
import { Button, IconButton, Input, TextArea } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { EmptyState, ErrorState, Person, Skeleton } from '../../ui/display';
import { BackToList } from '../../ui/listpage/Split';
import { Dialog, Menu } from '../../ui/overlays';
import { FilePicker, UploadContext } from '../../ui/pickers/FilePicker';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, type PickItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { Entry, useWriting } from '../../ui/writing';
import { ConversationAvatar, othersIn, peopleToAdd, textOf, useConversation, useJoined, useMarkRead, useMessages, useThread } from './data';

const NotIn = () => <EmptyState icon={MessagesSquare} title="You are not in this conversation." />;
const isGone = (err: unknown) => err instanceof ApiError && err.code === 'not_found';

function WriteBox({ conversationId, parentId = null, people, onSent }: { conversationId: string; parentId?: string | null; people: PersonRef[]; onSent?: () => void }) {
  const client = useQueryClient();
  const me = useMe().user.id;
  const w = useWriting(
    parentId ? `thread:${parentId}` : `conversation:${conversationId}`,
    async (input) => {
      await api(`/conversations/${conversationId}/messages`, { method: 'POST', body: { ...input, parentId } });
      refresh(client, 'conversation');
      onSent?.();
    },
    (input) => sendMessage.safeParse(input).error?.issues[0]?.message,
  );
  const ready = !w.isEmpty && !w.uploading;
  const label = parentId ? 'Write a reply' : 'Write a message';
  return (
    <div ref={w.box} className="relative flex shrink-0 flex-col gap-2 px-4 pt-2 pb-4 max-md:px-2 max-md:pb-2">
      <UploadContext value={w.track}>
        {w.attaching && <div className="max-h-48 overflow-y-auto pl-14 max-md:pl-0"><FilePicker label="Message files" hideLabel kind="files" value={w.draft.files} onChange={w.setFiles} /></div>}
      </UploadContext>
      <div className="flex items-start gap-2">
        <IconButton label="Attach files" aria-expanded={w.attaching} onClick={w.toggleFiles} className="mt-1 text-primary md:ml-2"><Paperclip size={18} aria-hidden /></IconButton>
        <div className="relative min-w-0 flex-1">
          {w.mentions(othersIn(people, me), <button type="button" className="sr-only">Mention someone</button>)}
          <TextArea hideLabel autoFocus label={label} placeholder={`${label}…`} rows={1} maxLength={5000} value={w.draft.body} onChange={w.type} error={w.error || undefined} className="field-sizing-content max-h-40 min-h-10 resize-none"
            onKeyDown={(e) => {
              // Enter also confirms a word in some languages' keyboards.
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (ready) void w.send();
            }} />
        </div>
        <Button pending={w.pending} disabled={!ready} onClick={() => void w.send()}>Send</Button>
      </div>
    </div>
  );
}

const MESSAGE_ROW = '-mx-2 rounded px-2 py-1.5';

function Line({ message: m, kind, marked = false }: { message: Message; kind: Conversation['kind']; marked?: boolean }) {
  const joined = useJoined();
  const navigate = useNavigate();
  const thread = `/messages/threads/${m.id}`;
  return (
    <Entry noun="message" path={`/messages/${m.id}`} subject="conversation" author={m.author} at={m.at} text={m} size={36} seq={m.seq} className={cx(MESSAGE_ROW, marked && 'bg-tint')}
      instead={m.kind === 'joined' ? `Joined ${joined(kind)}` : m.deleted ? textOf(m) : undefined}
      actions={m.kind === 'message' && !m.parentId && <IconButton label="Reply in thread" className="size-6" onClick={() => void navigate(thread)}><MessageCircleReply size={15} aria-hidden /></IconButton>}>
      {!m.parentId && m.replies.count > 0 && <Link to={thread} className="text-[13px] font-medium text-accent hover:underline">{m.replies.count} {m.replies.count === 1 ? 'reply' : 'replies'}</Link>}
    </Entry>
  );
}

function Information({ conversation: c, onClose }: { conversation: Conversation; onClose(): void }) {
  const client = useQueryClient();
  const me = useMe().user.id;
  const [name, setName] = useState(c.ownName);
  const [added, setAdded] = useState<PickItem[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const isGroup = c.kind === 'group';
  const changed = name.trim() !== c.ownName || added.length > 0;
  const save = async () => {
    setPending(true);
    try {
      await api(`/conversations/${c.id}`, { method: 'PATCH', body: { name: name.trim(), addIds: idsOf(added) } });
      refresh(client, 'conversation');
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title="Conversation Information" footer={isGroup && <Button pending={pending} disabled={!changed} onClick={() => void save()}>Save</Button>}>
      {isGroup ? <Input label="Name" maxLength={100} value={name} onChange={setName} placeholder={c.name} /> : <p className="flex items-center gap-3 text-lg font-medium"><ConversationAvatar conversation={c} size={40} />{c.name}</p>}
      <div>
        <h3 className="pb-2 font-semibold">People ({c.people.length})</h3>
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {c.people.map((p) => <li key={p.id} className="flex items-center gap-1"><Person person={p} size={28} />{p.id === me && <span className="text-muted"> (you)</span>}</li>)}
        </ul>
      </div>
      {isGroup && <RecordPicker label="Add People" multiple source={peopleToAdd(client, idsOf(c.people))} value={added} onChange={setAdded} error={error || undefined} />}
    </Dialog>
  );
}

function Leave({ conversation: c, onClose }: { conversation: Conversation; onClose(): void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const leave = async () => {
    setPending(true);
    try {
      await api(`/conversations/${c.id}/leave`, { method: 'POST' });
      client.setQueryData<Conversation[]>(['conversations', 'list'], (list) => list?.filter((x) => x.id !== c.id));
      void navigate('/messages');
      refresh(client, 'conversation');
    } catch (err) {
      toast(messageOf(err), 'error');
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`Leave “${c.name}”?`} description="You will no longer see its messages. Someone in it can add you again." footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button variant="danger" pending={pending} onClick={() => void leave()}>Leave</Button>
      </>
    } />
  );
}

function Header({ conversation: c }: { conversation: Conversation }) {
  const client = useQueryClient();
  const toast = useToast();
  const [showing, setShowing] = useState<'information' | 'leave' | null>(null);
  const mute = async () => {
    try {
      await api(`/conversations/${c.id}/muted`, { method: 'PUT', body: { muted: !c.muted } });
      refresh(client, 'conversation');
    } catch (err) {
      toast(messageOf(err), 'error');
    }
  };
  const Icon = c.muted ? BellOff : Bell;
  const muteLabel = c.muted ? 'Unmute' : 'Mute';
  return (
    <header className="flex h-[73px] shrink-0 items-center gap-4 border-b border-line px-4 max-md:gap-2">
      <Link to="/messages" aria-label="All messages" className="-ml-2 inline-flex size-10 shrink-0 items-center justify-center rounded text-primary hover:bg-hover md:hidden"><ChevronLeft size={22} aria-hidden /></Link>
      <ConversationAvatar conversation={c} size={56} />
      <div className="min-w-0">
        <h2 className="truncate">{c.name}</h2>
        <button type="button" onClick={() => setShowing('information')} className="block max-w-full truncate rounded text-[13px] text-muted hover:text-accent">View Conversation Information</button>
      </div>
      <span className="ml-auto flex gap-2">
        <IconButton label={muteLabel} className="text-primary" onClick={() => void mute()}><Icon size={18} aria-hidden /></IconButton>
        <Menu label="Conversation actions" trigger={<IconButton label="Conversation actions" className="text-primary"><EllipsisVertical size={18} aria-hidden /></IconButton>} items={[
          { label: 'View Information', onSelect: () => setShowing('information') },
          { label: muteLabel, onSelect: () => void mute() },
          ...(c.kind === 'group' ? [{ label: 'Leave', danger: true, onSelect: () => setShowing('leave') }] : []),
        ]} />
      </span>
      {showing === 'information' && <Information conversation={c} onClose={() => setShowing(null)} />}
      {showing === 'leave' && <Leave conversation={c} onClose={() => setShowing(null)} />}
    </header>
  );
}

/** A list that starts at its end and stays there as it grows, unless scrolled up. */
const LOG = 'flex min-h-0 flex-1 flex-col-reverse overflow-y-auto outline-offset-[-2px]';

function Open({ id }: { id: string }) {
  const conversation = useConversation(id);
  const [params] = useSearchParams();
  const target = params.has('at') ? Number(params.get('at')) : null;
  const { list, more, loading, loadOlder } = useMessages(id, target);
  const log = useRef<HTMLDivElement>(null);
  const items = list.data?.items ?? [];
  useMarkRead(`/conversations/${id}`, items.at(-1)?.seq, !!conversation.data?.unread);
  const isLoaded = target !== null && items.some((m) => m.seq === target);
  useEffect(() => {
    if (isLoaded) log.current?.querySelector(`[data-seq="${target}"]`)?.scrollIntoView({ block: 'center' });
  }, [isLoaded, target]);

  const error = conversation.error ?? list.error;
  if (isGone(error)) return <><BackToList to="/messages" /><NotIn /></>;
  const c = conversation.data;
  if (error && (!c || !list.data)) return <><BackToList to="/messages" /><ErrorState error={error} onRetry={() => void (conversation.refetch(), list.refetch())} /></>;
  if (!c) return <Skeleton />;
  return (
    <div className="flex h-full flex-col">
      <Header conversation={c} />
      {/* Counted from the bottom, so the distance to the top is what is left of the height. */}
      <div ref={log} role="log" aria-label={`Messages in ${c.name}`} tabIndex={0} className={LOG} onScroll={(e) => {
        const { scrollHeight, clientHeight, scrollTop } = e.currentTarget;
        if (scrollHeight - clientHeight + scrollTop < 200) loadOlder();
      }}>
        <div className="mb-auto flex flex-col px-4 py-2">
          {more && <Button variant="text" size="sm" className="self-center" pending={loading} onClick={loadOlder}>Show Earlier</Button>}
          {list.data ? <ol className="flex flex-col gap-1">{items.map((m) => <Line key={m.id} message={m} kind={c.kind} marked={m.seq === target} />)}</ol> : <Skeleton rows={4} />}
        </div>
      </div>
      <WriteBox conversationId={id} people={c.people} onSent={() => log.current?.scrollTo?.({ top: 0 })} />
    </div>
  );
}

export function ConversationPage() {
  const id = useParams().id!;
  return <Open key={id} id={id} />;
}

function OpenThread({ id }: { id: string }) {
  const thread = useThread(id);
  const conversation = useConversation(thread.data?.conversation.id);
  const replies = thread.data?.replies ?? [];
  const log = useRef<HTMLDivElement>(null);
  useMarkRead(`/messages/${id}`, replies.at(-1)?.seq);
  if (isGone(thread.error)) return <><BackToList to="/messages/threads" /><EmptyState icon={MessagesSquare} title="This thread is no longer here." /></>;
  if (thread.error && !thread.data) return <><BackToList to="/messages/threads" /><ErrorState error={thread.error} onRetry={() => void thread.refetch()} /></>;
  if (!thread.data) return <Skeleton />;
  const { conversation: place, parent } = thread.data;
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[73px] shrink-0 items-center border-b border-line px-4 max-md:gap-2">
        <Link to="/messages/threads" aria-label="All threads" className="-ml-2 inline-flex size-10 shrink-0 items-center justify-center rounded text-primary hover:bg-hover md:hidden"><ChevronLeft size={22} aria-hidden /></Link>
        <div className="flex min-w-0 flex-col">
        <h2 className="font-semibold">Thread</h2>
        <Link to={`/messages/${place.id}?at=${parent.seq}`} className="self-start text-[13px] text-accent hover:underline">{place.name}</Link>
        </div>
      </header>
      <div ref={log} role="log" aria-label="Replies" tabIndex={0} className={LOG}>
        <ol className="mb-auto flex flex-col gap-1 px-4 py-2">
          <Line message={{ ...parent, replies: { count: 0, lastAt: null } }} kind={place.kind} />
          <li className="flex items-center gap-3 py-1 text-[13px] text-muted">{replies.length ? `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}` : 'No replies yet'}<span className="h-px flex-1 bg-line" /></li>
          {replies.map((m) => <Line key={m.id} message={m} kind={place.kind} />)}
        </ol>
      </div>
      <WriteBox conversationId={place.id} parentId={id} people={conversation.data?.people ?? []} onSent={() => log.current?.scrollTo?.({ top: 0 })} />
    </div>
  );
}

export function ThreadPage() {
  const id = useParams().id!;
  return <OpenThread key={id} id={id} />;
}
