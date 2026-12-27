import { Camera, File as FileIcon, Images, Paperclip, X } from 'lucide-react';
import { createContext, type SetStateAction, useContext, useEffect, useId, useRef, useState } from 'react';
import type { FileRef } from '@shared/contracts/common';
import { messageOf } from '../../api';
import { IconButton } from '../controls';
import { usePhone } from '../usePhone';
import { cx } from '../cx';
import { uploadFile, uploadPublicly } from './upload';

/** Lets a form wait until its files have arrived. */
export const UploadContext = createContext<(change: 1 | -1) => void>(() => {});

export const readableSize = (bytes: number) => (bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

interface Props {
  label: string;
  kind: 'pictures' | 'files';
  value: FileRef[];
  /** Several files can finish together, so this also takes a function of the current list. */
  onChange(value: SetStateAction<FileRef[]>): void;
  error?: string | undefined;
  hideLabel?: boolean;
  /** Says that at least one is needed. */
  mustAdd?: boolean;
  /** Where a portal's visitors send their files. */
  uploadTo?: string;
}

export function FilePicker({ label, kind, value, onChange, error, hideLabel = false, mustAdd = false, uploadTo }: Props) {
  const id = useId();
  const phone = usePhone();
  const track = useContext(UploadContext);
  const [sending, setSending] = useState<{ key: number; name: string; part: number }[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const next = useRef(0);
  const leaving = useRef(new AbortController());
  useEffect(() => {
    leaving.current = new AbortController();
    return () => leaving.current.abort();
  }, []);

  const add = (files: File[]) => {
    setFailed([]);
    for (const file of files) {
      const key = next.current++;
      setSending((list) => [...list, { key, name: file.name, part: 0 }]);
      track(1);
      const onProgress = (part: number) => setSending((list) => list.map((s) => (s.key === key ? { ...s, part } : s)));
      const { signal } = leaving.current;
      (uploadTo ? uploadPublicly(uploadTo, file, onProgress, signal) : uploadFile(file, onProgress, signal))
        .then((saved) => onChange((list) => [...list, saved]))
        .catch((err: unknown) => setFailed((list) => [...list, `${file.name}: ${messageOf(err)}`]))
        .finally(() => {
          setSending((list) => list.filter((s) => s.key !== key));
          track(-1);
        });
    }
  };
  const Icon = kind !== 'pictures' ? Paperclip : phone ? Images : Camera;
  const remove = (f: FileRef, className?: string) => (
    <IconButton label={`Remove ${f.name}`} onClick={() => onChange((list) => list.filter((x) => x.id !== f.id))} className={cx('size-6 max-md:size-9', className)}><X size={14} aria-hidden /></IconButton>
  );

  return (
    <div className="flex flex-col gap-1.5">
      <span className={hideLabel ? 'sr-only' : 'font-semibold'}>{label}{mustAdd && <span className="font-normal text-muted"> (Required)</span>}</span>
      <label
        htmlFor={id}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          add([...e.dataTransfer.files]);
        }}
        className={cx('flex cursor-pointer items-center justify-center gap-1.5 rounded border border-dashed border-accent bg-tint text-[13px] font-medium text-accent focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary', kind === 'pictures' ? 'h-25 flex-col' : 'h-12', over && 'border-solid')}
      >
        <Icon size={kind === 'pictures' ? 20 : 16} aria-hidden />
        <span>{kind === 'pictures' ? (phone ? 'Add pictures' : 'Add or drag pictures') : phone ? 'Attach files' : 'Attach or drag files'}</span>
        <input
          id={id}
          type="file"
          multiple
          accept={kind === 'pictures' ? 'image/*' : undefined}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          className="sr-only"
          onChange={(e) => {
            add([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </label>
      {kind === 'pictures' && phone && (
        <label className="flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded border border-primary font-medium text-primary focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary">
          <Camera size={17} aria-hidden />Take Photo
          <input type="file" accept="image/*" capture="environment" aria-label={`Take Photo: ${label}`} className="sr-only" onChange={(e) => {
            add([...(e.target.files ?? [])]);
            e.target.value = '';
          }} />
        </label>
      )}
      {kind === 'pictures' && value.length > 0 && (
        <ul className="flex flex-wrap gap-3 pt-2">
          {value.map((f) => (
            <li key={f.id} className="relative">
              <img src={f.thumbnailUrl ?? f.url} alt={f.name} className="size-20 rounded border border-line object-cover" />
              {remove(f, 'absolute -top-2 -right-2 rounded-full border border-line bg-white')}
            </li>
          ))}
        </ul>
      )}
      {kind === 'files' && value.map((f) => (
        <div key={f.id} className="flex items-center gap-2 rounded border border-line px-3 py-1.5">
          <FileIcon size={16} className="shrink-0 text-primary" aria-hidden />
          <span className="truncate">{f.name}</span>
          <span className="text-muted">{readableSize(f.size)}</span>
          {remove(f, 'ml-auto')}
        </div>
      ))}
      {sending.map((s) => (
        <div key={s.key} className="flex items-center gap-3 text-muted">
          <span className="truncate">{s.name}</span>
          <progress aria-label={`Uploading ${s.name}`} value={s.part} className="h-1.5 flex-1 accent-primary" />
        </div>
      ))}
      {[...failed, ...(error ? [error] : [])].map((message) => <p key={message} role="alert" className="text-danger">{message}</p>)}
    </div>
  );
}
