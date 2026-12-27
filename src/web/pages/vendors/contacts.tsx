import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { vendorContact, type VendorContact } from '@shared/contracts/vendor';
import { ApiError, messageOf } from '../../api';
import { Button, IconButton, Input } from '../../ui/controls';
import { Avatar } from '../../ui/display';
import { Dialog } from '../../ui/overlays';

const BLANK: VendorContact = { name: '', role: '', email: '', phone: '' };
const same = (a: VendorContact, b: VendorContact) => (Object.keys(BLANK) as (keyof VendorContact)[]).every((k) => a[k] === b[k]);
/** Someone else may have moved, changed or removed contacts since this one was chosen. */
function placeOf(chosen: VendorContact, contacts: VendorContact[]) {
  const at = contacts.findIndex((c) => same(c, chosen));
  if (at < 0) throw new ApiError('stale', 'Someone else changed or removed this contact. Close this and look again.');
  return at;
}
const nameOf = (c: VendorContact) => c.name || c.email || c.phone;

function ContactDialog({ contact, onSave, onClose }: { contact: VendorContact | null; onSave(c: VendorContact): Promise<void> | void; onClose(): void }) {
  const [values, setValues] = useState(contact ?? BLANK);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const field = (key: keyof VendorContact) => ({ value: values[key], onChange: (v: string) => setValues((old) => ({ ...old, [key]: v })), error: errors[key], maxLength: 200 });
  const save = async () => {
    const checked = vendorContact.safeParse(values);
    if (!checked.success) return setErrors(Object.fromEntries(checked.error.issues.map((i) => [i.path.join('.'), i.message])));
    setPending(true);
    try {
      await onSave(checked.data);
      onClose();
    } catch (err) {
      setErrors({ '': messageOf(err) });
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={contact ? 'Edit Contact' : 'New Contact'} footer={
      <>
        <Button variant="text" onClick={onClose}>Cancel</Button>
        <Button pending={pending} onClick={() => void save()}>Save</Button>
      </>
    }>
      <Input label="Full Name" {...field('name')} />
      <Input label="Role" {...field('role')} />
      <Input label="Email" type="email" {...field('email')} />
      <Input label="Phone Number" type="tel" {...field('phone')} />
      {errors[''] && <p role="alert" className="text-danger">{errors['']}</p>}
    </Dialog>
  );
}

/** The contacts of a vendor or customer. Without `onChange` they can only be read. */
export function ContactList({ of = 'vendor', contacts, onChange }: { of?: 'vendor' | 'customer'; contacts: VendorContact[]; onChange?: ((contacts: VendorContact[]) => Promise<void> | void) | undefined }) {
  const [editing, setEditing] = useState<VendorContact | 'new' | null>(null);
  const [removing, setRemoving] = useState<VendorContact | null>(null);
  const [error, setError] = useState('');
  const remove = async () => {
    try {
      const at = placeOf(removing!, contacts);
      await onChange!(contacts.filter((_, i) => i !== at));
      setRemoving(null);
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <div className="flex flex-col items-start gap-2">
      {contacts.length > 0 && (
        <div className="w-full overflow-x-auto rounded border border-line shadow-sm">
          <table className="w-full min-w-[600px] text-left">
            <thead><tr className="border-b border-line">{['Full Name', 'Role', 'Email', 'Phone Number'].map((h) => <th key={h} scope="col" className="px-4 py-2.5 font-medium">{h}</th>)}{onChange && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {contacts.map((c, i) => (
                <tr key={i} className="border-b border-line last:border-b-0">
                  <td className="px-4 py-2"><span className="inline-flex items-center gap-1.5"><Avatar name={nameOf(c)} src={null} size={24} />{c.name}</span></td>
                  <td className="px-4">{c.role}</td>
                  <td className="px-4">{c.email && <a href={`mailto:${c.email}`} className="text-accent hover:underline">{c.email}</a>}</td>
                  <td className="px-4">{c.phone && <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="text-accent hover:underline">{c.phone}</a>}</td>
                  {onChange && (
                    <td className="px-2 whitespace-nowrap">
                      <IconButton label={`Edit ${nameOf(c)}`} onClick={() => setEditing(c)}><Pencil size={16} aria-hidden /></IconButton>
                      <IconButton label={`Delete ${nameOf(c)}`} className="text-danger" onClick={() => (setError(''), setRemoving(c))}><Trash2 size={16} aria-hidden /></IconButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!contacts.length && !onChange && <p className="text-muted">No contacts</p>}
      {onChange && contacts.length < 50 && <Button variant="text" size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => setEditing('new')}>New Contact</Button>}
      {editing !== null && (
        <ContactDialog contact={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
          onSave={async (c) => onChange!(editing === 'new' ? [...contacts, c] : contacts.with(placeOf(editing, contacts), c))} />
      )}
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title={`Delete ${removing ? nameOf(removing) : 'contact'}?`} description={`This contact is removed from the ${of}.`} footer={
        <>
          <Button variant="text" onClick={() => setRemoving(null)}>Cancel</Button>
          <Button variant="danger" onClick={() => void remove()}>Delete</Button>
        </>
      }>{error && <p role="alert" className="text-danger">{error}</p>}</Dialog>
    </div>
  );
}
