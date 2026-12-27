import type { ReactNode } from 'react';
import { Button } from '../controls';
import { Dialog } from '../overlays';

/** The frame around `useDialogForm`. Enter saves. */
export function FormDialog({ title, description, action = 'Save', form, onClose, wide = false, remove, children }: { title: string; description?: ReactNode; action?: string; form: { save(): Promise<void>; pending: boolean; formError: string }; onClose(): void; wide?: boolean; /** Takes away what is being edited. */ remove?: { label: string; pending: boolean; error: string; run(): Promise<void> } | undefined; children: ReactNode }) {
  return (
    <Dialog open onClose={onClose} title={title} description={description} wide={wide} footer={
      <>
        {remove && <Button variant="text" className="mr-auto text-danger" pending={remove.pending} onClick={() => void remove.run()}>{remove.label}</Button>}
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button pending={form.pending} onClick={() => void form.save()}>{action}</Button>
      </>
    }>
      <form noValidate className="flex flex-col gap-4" onSubmit={(e) => {
        e.preventDefault();
        // A dialog can open from within another form, which must not be sent along.
        e.stopPropagation();
        void form.save();
      }}>
        {children}
        {(form.formError || remove?.error) && <p role="alert" className="text-danger">{form.formError || remove?.error}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
