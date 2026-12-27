import { useQuery } from '@tanstack/react-query';
import { Wrench } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import type { FilledProcedure, WorkOrder } from '@shared/contracts/workorder';
import { type Field, missingFields, scoreOf } from '@shared/procedure';
import { api, useCan } from '../../api';
import { useFormat } from '../../format';
import { Button } from '../../ui/controls';
import { ErrorState, Skeleton } from '../../ui/display';
import { fieldElementId, ProcedureView } from '../../ui/procedure/ProcedureView';
import { StatusText } from '../../ui/workorder';
import { useAnswers } from './answers';

/** The procedure of a work order, to fill in. `attempts` counts the times finishing was refused, which shows what is missing. */
export function ProcedureForm({ wo, attempts }: { wo: WorkOrder; attempts: number }) {
  const navigate = useNavigate();
  const { dateTime } = useFormat();
  const mayAnswer = useCan('workorder.change_status') && wo.status !== 'done';
  const mayCreate = useCan('workorder.create');
  const { data, error, refetch } = useQuery({ queryKey: ['workorders', 'procedure', wo.id], queryFn: () => api<FilledProcedure>(`/workorders/${wo.id}/procedure`) });
  const { answers, save, errorOf, retry, undo, filesOf } = useAnswers(wo.id, data);
  const missing = useMemo(() => new Set(attempts && data ? missingFields(data.items, answers).map((f) => f.id) : []), [attempts, data, answers]);
  useEffect(() => {
    const first = data?.items.find((i) => errorOf(i.id) || missing.has(i.id))?.id;
    if (!attempts || !first) return;
    const element = document.getElementById(fieldElementId(first));
    element?.scrollIntoView({ block: 'center' });
    element?.focus({ preventScroll: true });
  }, [attempts]);

  if (!data) return <section aria-label={wo.procedure!.name} className="border-b border-line px-2 py-6">{error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <Skeleton rows={2} />}</section>;
  const score = data.scoring ? scoreOf(data.items, answers) : null;
  const isLow = !!score?.complete && data.goal !== null && score.percent < data.goal;
  const correct = (title: string, field: Field | null) => (
    <Button variant="outline" size="sm" className="self-start" icon={<Wrench size={14} aria-hidden />} onClick={() => void navigate('/workorders/create', { state: { corrective: { of: wo, title, field: field && { id: field.id, label: field.label } } } })}>Create Corrective Work Order</Button>
  );
  const made = (fieldId: string | null) => data.correctives.filter((c) => c.fieldId === fieldId).map((c) => (
    <p key={c.id} className="flex items-center gap-3"><Link to={`/workorders/${c.id}`} className="text-accent hover:underline">#{c.number} {c.title}</Link><StatusText status={c.status} size={13} /></p>
  ));
  return (
    <section aria-label={data.name} className="flex flex-col gap-4 border-b border-line px-2 py-6">
      <div className="flex items-center justify-between gap-3 max-md:flex-wrap">
        <h3 className="text-lg font-semibold wrap-anywhere">{data.name}</h3>
        {score && <span className="shrink-0 text-muted">Score: {score.earned} of {score.possible} ({score.percent}%)</span>}
      </div>
      {(isLow || data.correctives.some((c) => c.fieldId === null)) && (
        <div className="flex flex-col gap-2 rounded bg-warn-tint p-4">
          {isLow && <p>The score is below the goal of {data.goal}%.</p>}
          {made(null)}
          {isLow && mayCreate && correct(`Low score: ${data.name}`, null)}
        </div>
      )}
      <ProcedureView items={data.items} named={data} answers={answers} filesOf={filesOf} missing={missing} onAnswer={mayAnswer ? (f, value, files) => save(f.id, value, files) : undefined} below={(f) => {
        const given = data.answers[f.id];
        const answer = answers[f.id];
        const problem = errorOf(f.id);
        const isBad = f.type === 'inspection' && (answer === 'flag' || answer === 'fail');
        return (
          <>
            {problem && (
              <div className="flex flex-wrap items-center gap-x-2">
                <p role="alert" className="text-danger">Not saved. {problem}</p>
                {mayAnswer && <Button variant="text" size="sm" onClick={() => retry(f.id)}>Try Again</Button>}
                <Button variant="text" size="sm" onClick={() => undo(f.id)}>Undo</Button>
              </div>
            )}
            {given && !problem && <p className="text-[13px] text-muted">{given.by?.name ?? 'Someone'}, {dateTime(given.at)}</p>}
            {made(f.id)}
            {isBad && mayCreate && correct(`${answer === 'fail' ? 'Failed' : 'Flagged'}: ${f.label}`.slice(0, 250), f)}
          </>
        );
      }} />
    </section>
  );
}
