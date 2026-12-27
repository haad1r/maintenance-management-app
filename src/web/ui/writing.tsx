import { useQueryClient } from '@tanstack/react-query';
import { EllipsisVertical, File as FileIcon } from 'lucide-react';
import { Fragment, type ReactNode, type SetStateAction, useEffect, useRef, useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import type { PersonRef } from '@shared/contracts/people';
import { api, messageOf, refresh, useMe } from '../api';
import { useFormat } from '../format';
import { Button, IconButton, TextArea } from './controls';
import { cx } from './cx';
import { Avatar } from './display';
import { Dialog, Menu, Popover } from './overlays';
import { PickList } from './pickers/PickList';
import { idsOf, type PickItem, type PickSource } from './pickers/sources';
import { useToast } from './toast';

/** True while this window can be seen. */
export function useVisible() {
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

interface Draft {
  body: string;
  mentions: PickItem[];
  files: FileRef[];
}
export interface Written {
  body: string;
  mentions: string[];
  fileIds: string[];
}
const EMPTY: Draft = { body: '', mentions: [], files: [] };
/** What is not sent yet, kept while moving between pages. */
const drafts = new Map<string, Draft>();
const draftOf = (key: string) => drafts.get(key) ?? EMPTY;
/** What is on its way, each ending with what went wrong, if anything. */
const sending = new Map<string, Promise<string>>();

/** Writing something to send, with mentions and files. `key` tells drafts apart; `problem` says why it cannot be sent yet. */
export function useWriting(key: string, post: (input: Written) => Promise<unknown>, problem: (input: Written) => string | undefined) {
  const [draft, setDraft] = useState(draftOf(key));
  const [attaching, setAttaching] = useState(draft.files.length > 0);
  const [picking, setPicking] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const caret = useRef(0);
  const area = () => box.current!.querySelector('textarea')!;

  const change = (patch: Partial<Draft>) => {
    const next = { ...draftOf(key), ...patch };
    drafts.set(key, next);
    setDraft(next);
  };
  const type = (body: string) => {
    setError('');
    const at = area().selectionStart;
    // Typing @ at the start of a word offers people.
    if (body.length > draft.body.length && /(^|\s)@$/.test(body.slice(0, at))) {
      caret.current = at;
      setPicking(true);
    }
    change({ body });
  };
  const mention = (person: PickItem) => {
    const before = draft.body.slice(0, caret.current).replace(/(^|\s)@$/, '$1');
    const after = draft.body.slice(caret.current).replace(/^ /, '');
    const start = `${before}@${person.name} `;
    caret.current = start.length;
    change({ body: start + after, mentions: [...draft.mentions.filter((m) => m.id !== person.id), person] });
    setPicking(false);
  };
  const follow = async (outcome: Promise<string>) => {
    setPending(true);
    setError('');
    const went = await outcome;
    setPending(false);
    setError(went);
    if (went) return;
    const left = draftOf(key);
    setDraft(left);
    setAttaching(left.files.length > 0);
    // The button just pressed is now disabled, and would otherwise take the focus with it.
    if (box.current?.contains(document.activeElement) || document.activeElement === document.body) area().focus();
  };
  const send = async () => {
    if (sending.has(key)) return;
    const now = draftOf(key);
    const body = now.body.trim();
    const input = { body, mentions: idsOf(now.mentions.filter((m) => body.includes(`@${m.name}`))), fileIds: idsOf(now.files) };
    const wrong = problem(input);
    if (wrong) return setError(wrong);
    const outcome = post(input).then(() => {
      // What was typed or added in the meantime stays.
      const later = draftOf(key);
      drafts.set(key, {
        body: later.body.startsWith(now.body) ? later.body.slice(now.body.length) : later.body,
        mentions: later.mentions.filter((m) => !now.mentions.includes(m)),
        files: later.files.filter((f) => !input.fileIds.includes(f.id)),
      });
      return '';
    }, messageOf).finally(() => sending.delete(key));
    sending.set(key, outcome);
    await follow(outcome);
  };
  // Back where something is still being sent.
  useEffect(() => {
    const outcome = sending.get(key);
    if (outcome) void follow(outcome);
  }, []);

  return {
    box, draft, error, pending, type, send, attaching,
    uploading: uploads > 0,
    isEmpty: !draft.body.trim() && !draft.files.length,
    toggleFiles: () => setAttaching(!attaching || draft.files.length > 0),
    setFiles: (x: SetStateAction<FileRef[]>) => change({ files: typeof x === 'function' ? x(draftOf(key).files) : x }),
    track: (by: 1 | -1) => setUploads((n) => n + by),
    /** Offers people to mention, from a button or from typing @. */
    mentions: (source: PickSource, trigger: ReactNode) => (
      <Popover label="Mention someone" open={picking} trigger={trigger} onOpenChange={(open) => {
        if (open) caret.current = area().selectionStart;
        setPicking(open);
      }} onCloseAutoFocus={(e) => {
        e.preventDefault();
        area().focus();
        area().setSelectionRange(caret.current, caret.current);
      }}>
        <PickList label="Search people" source={source} selected={[]} onPick={mention} />
      </Popover>
    ),
  };
}

/** Text with the names of those mentioned in it standing out. */
function Body({ text, mentions }: { text: string; mentions: PersonRef[] }) {
  const names = mentions.map((m) => `@${m.name}`).sort((a, b) => b.length - a.length);
  if (!names.length) return <>{text}</>;
  const pattern = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
  return <>{text.split(pattern).map((part, i) => (i % 2 ? <span key={i} className="font-medium text-primary">{part}</span> : <Fragment key={i}>{part}</Fragment>))}</>;
}

interface EntryProps {
  noun: 'comment' | 'message';
  /** Where it is changed and deleted. */
  path: string;
  /** The kind of record that changes with it. */
  subject: string;
  author: PersonRef | null;
  at: string | Date;
  text: { body: string; mentions: PersonRef[]; files: FileRef[]; editedAt: string | Date | null };
  size?: number;
  /** Whether only its author may still change it. */
  fixed?: boolean;
  /** The name an outsider gave, who has no account. */
  guest?: string | null;
  /** Can be deleted by this person, though someone else wrote it. */
  removable?: boolean;
  /** Beside the name. */
  tag?: ReactNode;
  /** In place of the text, such as a notice. */
  instead?: string | undefined;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  seq?: number;
}

/** The files that came with something written. */
export const Attached = ({ files }: { files: FileRef[] }) =>
  files.length > 0 && (
    <ul className="flex flex-wrap gap-2 pt-2">
      {files.map((f) => (
        <li key={f.id}><a href={f.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded border border-line p-2 hover:bg-hover">
          {f.thumbnailUrl ? <img src={f.thumbnailUrl} alt={f.name} className="size-20 rounded object-cover" /> : <><FileIcon size={15} className="text-primary" aria-hidden />{f.name}</>}
        </a></li>
      ))}
    </ul>
  );

/** Something a person wrote: who, when and what. Its author can change or delete it. */
export function Entry({ noun, path, subject, author, at, text, size = 32, fixed = false, guest = null, removable = false, tag, instead, actions, children, className, seq }: EntryProps) {
  const me = useMe();
  const client = useQueryClient();
  const toast = useToast();
  const { dateTime } = useFormat();
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  const run = async (action: () => Promise<unknown>, after: () => void) => {
    setPending(true);
    try {
      await action();
      after();
      refresh(client, subject);
    } catch (err) {
      toast(messageOf(err), 'error');
    } finally {
      setPending(false);
    }
  };
  const name = guest ?? author?.name ?? 'Someone';
  const isOwn = !fixed && instead === undefined && author?.id === me.user.id;
  const label = `${noun[0]!.toUpperCase()}${noun.slice(1)} actions`;
  return (
    <li data-seq={seq} className={cx('group flex gap-3', className)}>
      <Avatar name={name} src={author?.avatarUrl ?? null} size={size} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-semibold">{name}</span>
          {tag}
          <span className={noun === 'comment' ? 'text-[13px] text-muted' : 'text-muted'}>{dateTime(at)}{text.editedAt && instead === undefined && ' (edited)'}</span>
          {editing === null && (
            <span className={cx('ml-auto flex', noun === 'message' && 'opacity-0 max-md:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100')}>
              {actions}
              {(isOwn || removable) && (
                <Menu label={label} items={[...(isOwn ? [{ label: 'Edit', onSelect: () => setEditing(text.body) }] : []), { label: 'Delete', danger: true, onSelect: () => setDeleting(true) }]}
                  trigger={<IconButton label={label} className="size-6 max-md:size-9"><EllipsisVertical size={15} aria-hidden /></IconButton>} />
              )}
            </span>
          )}
        </div>
        {instead !== undefined ? <p className="text-muted">{instead}</p> : editing === null ? (
          text.body && <p className="whitespace-pre-line wrap-anywhere"><Body text={text.body} mentions={text.mentions} /></p>
        ) : (
          <div className="flex flex-col gap-2 pt-1">
            <TextArea hideLabel autoFocus label={`Edit ${noun}`} maxLength={5000} value={editing} onChange={setEditing} />
            <div className="flex justify-end gap-2">
              <Button variant="text" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
              <Button size="sm" pending={pending} disabled={!editing.trim()} onClick={() => void run(() => api(path, { method: 'PATCH', body: { body: editing } }), () => setEditing(null))}>Save</Button>
            </div>
          </div>
        )}
        <Attached files={text.files} />
        {children}
      </div>
      <Dialog open={deleting} onClose={() => setDeleting(false)} title={`Delete this ${noun}?`} description="It disappears for everyone." footer={
        <>
          <Button variant="text" onClick={() => setDeleting(false)}>Cancel</Button>
          <Button variant="danger" pending={pending} onClick={() => void run(() => api(path, { method: 'DELETE' }), () => setDeleting(false))}>Delete</Button>
        </>
      } />
    </li>
  );
}
