import { useRef, useState } from 'react';
import type { ZodType } from 'zod';
import { ApiError, messageOf } from '../../api';

interface Options<V extends object, I> {
  start: V;
  /** From what the dialog holds to what the server takes. */
  toInput(values: V): object;
  schema: ZodType<I>;
  send(input: I): Promise<unknown>;
  onDone(): void;
}

/** A short form in a dialog: checks it, sends it once, and stays open with the reason when that fails. */
export function useDialogForm<V extends object, I>({ start, toInput, schema, send, onDone }: Options<V, I>) {
  const [values, setValues] = useState(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const save = async () => {
    if (busy.current) return;
    setFormError('');
    const checked = schema.safeParse(toInput(values));
    if (!checked.success) {
      const fields: Record<string, string> = {};
      for (const issue of checked.error.issues) fields[issue.path.join('.')] ??= issue.message;
      return setErrors(fields);
    }
    busy.current = true;
    setPending(true);
    setErrors({});
    try {
      await send(checked.data);
      onDone();
    } catch (err) {
      setErrors(err instanceof ApiError ? err.fields : {});
      setFormError(messageOf(err));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  return {
    values,
    errors,
    formError,
    pending,
    save,
    set: <K extends keyof V>(field: K, value: V[K]) => setValues((v) => ({ ...v, [field]: value })),
  };
}
