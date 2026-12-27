import { FileStack } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Template } from '@shared/contracts/template';
import { api, messageOf, useCan } from '../../api';
import { Dialog, type MenuItem } from '../../ui/overlays';
import { PickList } from '../../ui/pickers/PickList';
import { templateSource } from '../../ui/pickers/sources';
import { useToast } from '../../ui/toast';

/** An entry for a create button's menu, and the list it opens. */
export function useTemplates(onChosen: (template: Template) => void) {
  const toast = useToast();
  const canUse = useCan('template.view');
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => list.current?.querySelector('input')?.focus());
    return () => clearTimeout(timer);
  }, [open]);
  const choose = async (id: string) => {
    try {
      const template = await api<Template>(`/templates/${id}`);
      setOpen(false);
      onChosen(template);
    } catch (err) {
      toast(messageOf(err), 'error');
    }
  };
  return {
    items: canUse ? [{ label: 'Use a Template', icon: <FileStack size={16} aria-hidden />, onSelect: () => setOpen(true) }] satisfies MenuItem[] : [],
    dialog: <Dialog open={open} onClose={() => setOpen(false)} title="Choose a Template"><div ref={list}><PickList label="Search Work Order Templates" source={templateSource} selected={[]} onPick={(t) => void choose(t.id)} /></div></Dialog>,
  };
}
