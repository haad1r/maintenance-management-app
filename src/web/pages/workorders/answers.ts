import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { FileRef } from '@shared/contracts/common';
import type { FilledProcedure, GivenAnswer } from '@shared/contracts/workorder';
import { type Answer, type Answers, shownItems } from '@shared/procedure';
import { api, ApiError, messageOf } from '../../api';

/** What was entered, until the server has it. With an error it waits for the person, also after looking at something else. */
interface Draft { value: Answer; files: FileRef[]; error?: string }
type Drafts = Record<string, Draft>;

const draftsKey = (workOrderId: string) => ['answer-drafts', workOrderId];
const filledKey = (workOrderId: string) => ['workorders', 'procedure', workOrderId];
const without = <T,>(all: Record<string, T>, id: string) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
const together = (filled: FilledProcedure | undefined, drafts: Drafts): Answers => ({
  ...Object.fromEntries(Object.entries(filled?.answers ?? {}).map(([id, a]) => [id, a.value])),
  ...Object.fromEntries(Object.entries(drafts).map(([id, d]) => [id, d.value])),
});

/** Answers on their way, by work order. */
const saving = new Map<string, Promise<void>>();

/** Waits for answers on their way. Finishing the work locks them, so it must not go on without one that failed. */
export async function answersSaved(client: QueryClient, workOrderId: string): Promise<void> {
  await saving.get(workOrderId);
  const drafts = client.getQueryData<Drafts>(draftsKey(workOrderId)) ?? {};
  const filled = client.getQueryData<FilledProcedure>(filledKey(workOrderId));
  const shown = filled && new Set(shownItems(filled.items, together(filled, drafts)).map((i) => i.id));
  if (Object.entries(drafts).some(([id, d]) => d.error && (!shown || shown.has(id)))) throw new ApiError('invalid', 'Some answers are not saved yet. Try those again first.');
}

export function useAnswers(workOrderId: string, filled: FilledProcedure | undefined) {
  const client = useQueryClient();
  const key = draftsKey(workOrderId);
  const { data: drafts } = useQuery<Drafts>({ queryKey: key, queryFn: () => ({}), initialData: {}, enabled: false, staleTime: Infinity, gcTime: Infinity });
  const change = (now: (all: Drafts) => Drafts) => client.setQueryData<Drafts>(key, (all) => now(all ?? {}));
  const save = (id: string, value: Answer, files: FileRef[] = []) => {
    const draft: Draft = { value, files };
    change((all) => ({ ...all, [id]: draft }));
    // A newer one for the same field has its own turn.
    const settle = (next: (all: Drafts) => Drafts) => change((all) => (all[id] === draft ? next(all) : all));
    const send = async () => {
      try {
        const { answer } = await api<{ answer: GivenAnswer | null }>(`/workorders/${workOrderId}/procedure/answers/${encodeURIComponent(id)}`, { method: 'PUT', body: { value } });
        client.setQueryData<FilledProcedure>(filledKey(workOrderId), (old) => old && { ...old, answers: answer ? { ...old.answers, [id]: answer } : without(old.answers, id) });
        settle((all) => without(all, id));
      } catch (err) {
        settle((all) => ({ ...all, [id]: { ...draft, error: messageOf(err) } }));
      }
    };
    // One after the other, so the last one entered is the one that stays.
    saving.set(workOrderId, (saving.get(workOrderId) ?? Promise.resolve()).then(send));
  };
  const answers = useMemo(() => together(filled, drafts), [filled, drafts]);
  return {
    answers,
    save,
    errorOf: (id: string) => drafts[id]?.error,
    retry: (id: string) => save(id, drafts[id]!.value, drafts[id]!.files),
    undo: (id: string) => change((all) => without(all, id)),
    filesOf: (id: string) => drafts[id]?.files ?? filled?.answers[id]?.files ?? [],
  };
}
