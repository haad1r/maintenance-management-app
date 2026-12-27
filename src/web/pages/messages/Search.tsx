import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search as SearchIcon } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { Conversation, FoundMessage } from '@shared/contracts/message';
import { api, messageOf, refresh } from '../../api';
import { useFormat } from '../../format';
import { Button, Input } from '../../ui/controls';
import { cx } from '../../ui/cx';
import { Avatar } from '../../ui/display';
import { Dialog } from '../../ui/overlays';
import { useDebounced } from '../../ui/pickers/PickList';
import { RecordPicker } from '../../ui/pickers/RecordPicker';
import { idsOf, type PickItem } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';
import { ConversationAvatar, peopleToAdd, useConversations, usePeople } from './data';

/** Opens the conversation with these people, or begins one. */
function useStart() {
  const client = useQueryClient();
  const navigate = useNavigate();
  return async (body: { personIds: string[]; name?: string }) => {
    const { id } = await api<Conversation>('/conversations', { method: 'POST', body });
    refresh(client, 'conversation');
    await navigate(`/messages/${id}`);
  };
}

interface Choice {
  id: string;
  group: string;
  show: ReactNode;
  open(): unknown;
}

const key = 'inline-flex h-5 items-center rounded border border-line bg-white px-1 text-[11px] font-medium text-ink shadow-[0_1px_0_var(--color-line)]';

/** Finds conversations, people to write to and messages. */
export function MessageSearch() {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const start = useStart();
  const { dayOf } = useFormat();
  const [text, setText] = useState('');
  const [isOpen, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = text.trim().toLowerCase();
  const late = useDebounced(q, 200);
  const conversations = useConversations();
  const people = usePeople();
  const found = useQuery({
    queryKey: ['conversations', 'search', late],
    queryFn: () => api<{ items: FoundMessage[] }>(`/messages/search?q=${encodeURIComponent(late)}`).then((a) => a.items),
    enabled: late !== '',
    placeholderData: keepPreviousData,
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const matches = (name: string) => name.toLowerCase().includes(q);
  const list = conversations.data ?? [];
  const already = list.filter((c) => c.kind === 'direct').flatMap((c) => c.people.map((p) => p.id));
  const choices: Choice[] = !q ? [] : [
    ...list.filter((c) => matches(c.name)).map((c) => ({ id: c.id, group: 'Conversations', show: <><ConversationAvatar conversation={c} size={24} /><span className="truncate">{c.name}</span></>, open: () => navigate(`/messages/${c.id}`) })),
    ...(people.data ?? []).filter((p) => matches(p.name) && !already.includes(p.id)).map((p) => ({ id: p.id, group: 'People', show: <><Avatar name={p.name} src={p.avatarUrl} size={24} /><span className="truncate">{p.name}</span></>, open: () => start({ personIds: [p.id] }) })),
    ...(late ? (found.data ?? []) : []).map((m) => ({
      id: m.id,
      group: 'Messages',
      show: <span className="min-w-0"><span className="line-clamp-2 wrap-anywhere">{m.body}</span><span className="block truncate text-xs text-muted">{m.author?.name} in {m.conversation.name}, {dayOf(m.at)}</span></span>,
      open: () => navigate(m.parentId ? `/messages/threads/${m.parentId}` : `/messages/${m.conversation.id}?at=${m.seq}`),
    })),
  ];
  const at = Math.min(active, Math.max(choices.length - 1, 0));
  const isShown = isOpen && q !== '';
  const choose = async (c: Choice) => {
    setOpen(false);
    setText('');
    try {
      await c.open();
    } catch (err) {
      toast(messageOf(err), 'error');
    }
  };
  const move = (to: number) => {
    const next = Math.min(Math.max(to, 0), choices.length - 1);
    setActive(next);
    document.getElementById(`${id}-${choices[next]?.id}`)?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <div className="relative w-[300px] min-w-40 shrink max-md:order-last max-md:w-full">
      <div className="flex h-10 items-center gap-3 rounded border border-line px-3.5 focus-within:border-primary">
        <SearchIcon size={17} className="shrink-0" aria-hidden />
        <input ref={input} role="combobox" aria-label="Search or start a new message" aria-expanded={isShown} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" placeholder="Search or start a new…"
          aria-activedescendant={isShown && choices[at] ? `${id}-${choices[at].id}` : undefined}
          value={text}
          onChange={(e) => (setText(e.target.value), setActive(0), setOpen(true))}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') move(at + 1);
            else if (e.key === 'ArrowUp') move(at - 1);
            else if (e.key === 'Enter' && isShown && choices[at]) void choose(choices[at]);
            else if (e.key === 'Escape') setOpen(false);
            else return;
            e.preventDefault();
          }}
          className="w-full min-w-0 outline-none placeholder:text-faint" />
        {!text && <span aria-hidden className="flex shrink-0 items-center gap-1 text-xs text-muted max-md:hidden"><kbd className={key}>Ctrl</kbd>+<kbd className={key}>K</kbd></span>}
      </div>
      {isShown && (
        // Pressing on a choice must not take the focus away first, which would close the list.
        <div onMouseDown={(e) => e.preventDefault()} className="absolute top-full right-0 z-30 mt-1 max-h-[70vh] w-96 max-md:max-h-[50vh] max-md:w-full overflow-y-auto rounded border border-line bg-white py-1 shadow-lg">
          <ul id={`${id}-list`} role="listbox" aria-label="Found">
            {choices.map((c, i) => [
              c.group !== choices[i - 1]?.group && <li key={c.group} role="presentation" className="px-3 pt-2 pb-1 text-xs font-medium text-muted">{c.group}</li>,
              <li key={c.id} id={`${id}-${c.id}`} role="option" aria-selected={i === at} onClick={() => void choose(c)} onMouseMove={() => setActive(i)} className={cx('flex items-center gap-2 px-3 py-1.5', i === at && 'bg-tint')}>{c.show}</li>,
            ])}
          </ul>
          {!choices.length && <p className="px-3 py-2 text-muted">{late !== q || found.isFetching ? 'Searching…' : 'Nothing found.'}</p>}
        </div>
      )}
    </div>
  );
}

export function NewMessage({ onClose }: { onClose(): void }) {
  const client = useQueryClient();
  const start = useStart();
  const [people, setPeople] = useState<PickItem[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const isGroup = people.length > 1;
  const begin = async () => {
    setPending(true);
    try {
      await start({ personIds: idsOf(people), name: isGroup ? name.trim() : '' });
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title="New Message" footer={<Button pending={pending} disabled={!people.length} onClick={() => void begin()}>Start</Button>}>
      <RecordPicker label="To" multiple source={peopleToAdd(client)} value={people} onChange={setPeople} error={error || undefined} />
      {isGroup && <Input label="Group name (optional)" maxLength={100} value={name} onChange={setName} />}
    </Dialog>
  );
}
