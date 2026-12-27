import { ChevronLeft } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { Button, IconButton } from '../controls';
import { Dialog } from '../overlays';
import { UploadContext } from '../pickers/FilePicker';
import type { FormState } from './useRecordForm';

/** What went wrong with saving, and how to go on. */
export function SaveNotices({ form }: { form: FormState }) {
  return (
    <>
      {form.formError && (
        <div role="alert" className="flex items-center justify-between gap-4 rounded bg-danger-tint px-4 py-3 text-danger">
          <span>{form.formError}</span>
          {form.isStale && <Button variant="outline" size="sm" onClick={() => void form.loadLatest()}>Load Latest</Button>}
        </div>
      )}
      {form.conflicts.length > 0 && (
        <p role="status" className="rounded bg-warn-tint px-4 py-3">Someone else also changed: {form.conflicts.join(', ')}. Your version is shown and will replace theirs when you save.</p>
      )}
    </>
  );
}

/** Asks before leaving a page with something unsaved. */
export const DiscardDialog = ({ form: { blocker } }: { form: FormState }) => (
  <Dialog open={blocker.state === 'blocked'} onClose={() => blocker.reset?.()} title="Discard changes?" description="What you entered here has not been saved." footer={
    <>
      <Button variant="text" onClick={() => blocker.reset?.()}>Keep Editing</Button>
      <Button variant="danger" onClick={() => blocker.proceed?.()}>Discard</Button>
    </>
  } />
);

/** The frame of every create and edit form: title, fields, and buttons that stay in view. */
export function RecordForm({ form, title, action, onCancel, back = false, children }: { form: FormState; title: string; action: string; onCancel(): void; back?: boolean; children: ReactNode }) {
  const body = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (form.failures) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [form.failures]);

  return (
    <>
      <form ref={body} aria-label={title} noValidate onSubmit={(e) => e.preventDefault()} className="flex h-full min-h-0 flex-col">
        <header className="flex min-h-[61px] items-center gap-3 border-b border-line px-6 max-md:min-h-[52px] max-md:px-4">
          {back && <IconButton label="Back" className="-ml-2" onClick={onCancel}><ChevronLeft size={18} aria-hidden /></IconButton>}
          <h2 className="text-xl font-semibold">{title}</h2>
        </header>
        <div className="relative flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-6 py-7 max-md:gap-6 max-md:px-4 max-md:py-5">
          <SaveNotices form={form} />
          <UploadContext value={form.trackUpload}>{children}</UploadContext>
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-line px-6 py-4 max-md:flex-wrap max-md:px-4 max-md:py-3">
          {form.uploading && <span role="status" className="mr-auto text-muted">Waiting for files to upload…</span>}
          <Button variant="text" onClick={onCancel}>Cancel</Button>
          <Button onClick={() => void form.submit()} pending={form.pending} disabled={form.uploading}>{action}</Button>
        </footer>
      </form>

      <DiscardDialog form={form} />
    </>
  );
}
