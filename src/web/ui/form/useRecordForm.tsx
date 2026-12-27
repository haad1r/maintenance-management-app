import { type SetStateAction, useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router';
import type { ZodType } from 'zod';
import { ApiError, messageOf } from '../../api';

interface Options<V extends object, R> {
  start: V;
  /** Left out when creating. */
  version?: number | undefined;
  /** What to call each field when someone else changed it too. */
  labels: { [K in keyof V]?: string };
  /** Where the server reports problems with a field, when that does not start with the field's own name. */
  inputs?: { [K in keyof V]?: string[] };
  /** From what the form holds to what the server takes. */
  toInput(values: V): object;
  schema: ZodType;
  save(body: object): Promise<R>;
  latest?(): Promise<{ values: V; version: number }>;
  onSaved(saved: R): void;
}

/** Each view of a list builds its details anew, so changing it also closes a form. */
const viewIn = (search: string) => new URLSearchParams(search).get('view');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Holds what is being typed, checks it, saves it once, and never loses it when saving fails. */
export function useRecordForm<V extends object, R>(options: Options<V, R>) {
  const [base, setBase] = useState({ values: options.start, version: options.version });
  const [values, setValues] = useState(options.start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [state, setState] = useState<'ready' | 'saving' | 'stale'>('ready');
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [uploads, setUploads] = useState(0);
  const [failures, setFailures] = useState(0);
  const inputs = useRef(options.inputs);
  const busy = useRef(false);
  const leaving = useRef(false);

  const dirty = !same(values, base.values);
  const shouldBlock = dirty || uploads > 0;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => shouldBlock && !leaving.current && (currentLocation.pathname !== nextLocation.pathname || viewIn(currentLocation.search) !== viewIn(nextLocation.search)));
  useEffect(() => {
    if (!shouldBlock) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [shouldBlock]);

  const set = useCallback(<K extends keyof V & string>(field: K, value: SetStateAction<V[K]>) => {
    setValues((v) => ({ ...v, [field]: typeof value === 'function' ? (value as (old: V[K]) => V[K])(v[field]) : value }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(field) && !inputs.current?.[field]?.includes(k))));
  }, []);

  const fail = (fields: Record<string, string>, message: string) => {
    setErrors(fields);
    setFormError(message);
    setFailures((n) => n + 1);
  };

  const submit = async () => {
    if (busy.current || uploads > 0) return;
    const input = options.toInput(values);
    const checked = options.schema.safeParse(input);
    if (!checked.success) {
      const fields: Record<string, string> = {};
      for (const issue of checked.error.issues) fields[issue.path.join('.')] ??= issue.message;
      return fail(fields, '');
    }
    busy.current = true;
    setState('saving');
    setErrors({});
    setFormError('');
    try {
      const saved = await options.save(base.version === undefined ? input : { ...input, version: base.version });
      leaving.current = true;
      // Stays "saving" until the form has gone, so a late second click cannot save twice.
      options.onSaved(saved);
    } catch (err) {
      setState(err instanceof ApiError && err.code === 'stale' && options.latest ? 'stale' : 'ready');
      fail(err instanceof ApiError ? err.fields : {}, messageOf(err));
      busy.current = false;
    }
  };

  /** Takes in what others saved, keeping whatever was typed here. */
  const loadLatest = async () => {
    try {
      const latest = await options.latest!();
      const both: string[] = [];
      const merged = { ...latest.values };
      for (const key of Object.keys(values) as (keyof V)[]) {
        if (same(values[key], base.values[key])) continue;
        merged[key] = values[key];
        const alsoTheirs = !same(latest.values[key], base.values[key]) && !same(latest.values[key], values[key]);
        if (alsoTheirs) both.push(options.labels[key] ?? String(key));
      }
      setBase(latest);
      setValues(merged);
      setConflicts(both);
      setFormError('');
      setState('ready');
    } catch (err) {
      setFormError(messageOf(err));
    }
  };

  return {
    values,
    set,
    errors,
    formError,
    failures,
    conflicts,
    uploading: uploads > 0,
    trackUpload: useCallback((change: 1 | -1) => setUploads((n) => n + change), []),
    pending: state === 'saving',
    isStale: state === 'stale',
    submit,
    loadLatest,
    blocker,
  };
}
/** The parts that do not depend on which fields a form has. */
export type FormState = Omit<ReturnType<typeof useRecordForm<object, unknown>>, 'values' | 'set'>;
