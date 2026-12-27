import { useQueryClient } from '@tanstack/react-query';
import { AtSign, Paperclip } from 'lucide-react';
import { useState } from 'react';
import { createComment } from '@shared/contracts/comment';
import { api, refresh } from '../../api';
import { Button, Checkbox, IconButton, TextArea } from '../../ui/controls';
import { FilePicker, UploadContext } from '../../ui/pickers/FilePicker';
import { personSource } from '../../ui/pickers/sources';
import { useWriting } from '../../ui/writing';

export const COMMENT_BOX = 'comment-box';

export function Composer({ workorderId, shared }: { workorderId: string; /** An outsider can see this work order. */ shared: boolean }) {
  const client = useQueryClient();
  // Asked for each comment anew, so that none goes out by accident.
  const [outside, setOutside] = useState(false);
  const w = useWriting(
    workorderId,
    (input) => api(`/workorders/${workorderId}/comments`, { method: 'POST', body: { ...input, shared: shared && outside } }).then(() => {
      setOutside(false);
      return refresh(client, 'workorder');
    }),
    (input) => createComment.safeParse(input).error?.issues[0]?.message,
  );
  return (
    <div ref={w.box} className="flex flex-col gap-2">
      <TextArea id={COMMENT_BOX} hideLabel label="Write a comment" placeholder="Write a comment…" rows={2} maxLength={5000} value={w.draft.body} onChange={w.type} error={w.error || undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void w.send();
        }} />
      <UploadContext value={w.track}>
        {w.attaching && <FilePicker label="Comment files" hideLabel kind="files" value={w.draft.files} onChange={w.setFiles} />}
      </UploadContext>
      <div className="flex items-center gap-1 max-md:flex-wrap max-md:gap-y-2">
        {w.mentions(personSource, <IconButton label="Mention someone"><AtSign size={17} aria-hidden /></IconButton>)}
        <IconButton label="Attach files" aria-expanded={w.attaching} onClick={w.toggleFiles}><Paperclip size={17} aria-hidden /></IconButton>
        {shared && <div className="ml-auto pr-2"><Checkbox label="Also show this outside" checked={outside} onChange={setOutside} /></div>}
        <Button size="sm" className={shared ? '' : 'ml-auto'} pending={w.pending} disabled={w.uploading} onClick={() => void w.send()}>Send</Button>
      </div>
    </div>
  );
}
