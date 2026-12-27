import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { type Dashboard, LOOKS, type Look, looksFor, MOST_MEASURES, type NewCard, newCard } from '@shared/contracts/dashboard';
import { MEASURE_KEYS, type Measure, measure, type Split, SPLITS, splitsFor } from '@shared/reports';
import { api, messageOf } from '../../api';
import { Button, Checkbox, Input, RadioGroup, Select } from '../../ui/controls';
import { FilterBar } from '../../ui/listpage/FilterBar';
import { useListParams } from '../../ui/listpage/state';
import { useToast } from '../../ui/toast';
import { FILTERS } from '../workorders/config';
import { AddToDashboard } from './AddToDashboard';
import { CardView } from './CardView';
import { Card, ReportPage, useMaySee, useReportFilters, useReports } from './common';
import { RangePicker } from './RangePicker';
import { seriesOf, useRange } from './state';

/** Puts a report together while it shows what comes out. All choices are in the address. */
export function Builder() {
  const [params, change] = useListParams();
  const filters = useReportFilters();
  const { range, setRange } = useRange();
  const may = useMaySee();
  const groups = useReports();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState(false);

  const measures = (params.get('measures') ?? 'created,completed').split(',').filter((m): m is Measure => MEASURE_KEYS.includes(m as Measure) && may(m as Measure));
  const splits = splitsFor(measures);
  const by = splits.find((s) => s === params.get('by')) ?? 'time';
  const looks = looksFor(by);
  const show = looks.find((l) => l === params.get('show')) ?? looks[0]!;
  const title = params.get('title') ?? '';
  const usual = measures.map((m) => measure(m).label).join(', ') + (by === 'time' ? '' : ` by ${SPLITS[by]}`);
  const card: NewCard = { title: title.trim() || usual, measures, by, show, range, filter: filters.filters };
  const [dashboardId, cardId] = [params.get('dashboard'), params.get('card')];
  const set = (key: string, value: string) => change((p) => (value || key === 'measures' ? p.set(key, value) : p.delete(key)));
  const toggle = (m: Measure, on: boolean) => set('measures', (on ? [...measures, m] : measures.filter((x) => x !== m)).join());
  const unit = measures[0] && measure(measures[0]).unit;

  const keep = async () => {
    setPending(true);
    try {
      // What is there now, since someone may have moved or added reports meanwhile.
      const d = await api<Dashboard>(`/dashboards/${dashboardId}`);
      if (!d.cards.some((c) => c.id === cardId)) {
        toast('This report was removed from the dashboard. To keep it, open Build Report and add it again.', 'error');
        setPending(false);
        return;
      }
      await api(`/dashboards/${dashboardId}`, { method: 'PATCH', body: { version: d.version, cards: d.cards.map((c) => (c.id === cardId ? { ...newCard.parse(card), id: c.id } : c)) } });
      await client.invalidateQueries({ queryKey: ['dashboards'] });
      void navigate(`/reporting/dashboards/${dashboardId}`);
    } catch (err) {
      toast(messageOf(err), 'error');
      setPending(false);
    }
  };
  return (
    <ReportPage title={cardId ? 'Edit Report' : 'Build Report'} beside={<RangePicker value={range} onChange={setRange} />} filters={<FilterBar defs={FILTERS} state={filters} savedPage="reports" />}
      action={cardId && dashboardId ? (
        <>
          <Button variant="text" onClick={() => void navigate(`/reporting/dashboards/${dashboardId}`)}>Cancel</Button>
          <Button pending={pending} disabled={!measures.length} onClick={() => void keep()}>Save</Button>
        </>
      ) : <AddToDashboard big card={card} disabled={!measures.length} onAdded={(d) => void navigate(`/reporting/dashboards/${d.id}`)} />}>
      <div className="grid grid-cols-[300px_1fr] items-start gap-4 max-md:grid-cols-1">
        <section aria-label="Choices" className="flex flex-col gap-5 rounded border border-line bg-white p-5">
          <Input label="Title" value={title} maxLength={120} placeholder={usual} onChange={(x) => set('title', x)} />
          <fieldset className="flex flex-col gap-4">
            <legend className="pb-1 font-semibold">Figures</legend>
            <p className="text-[13px] text-muted">Up to {MOST_MEASURES} of the same kind: numbers, hours or amounts.</p>
            {groups.map((g) => (
              <div key={g.key} role="group" aria-label={g.title} className="flex flex-col items-start gap-2">
                <p className="text-[13px] font-medium text-muted">{g.title}</p>
                {g.measures.map((m) => <Checkbox key={m} label={measure(m).label} checked={measures.includes(m)} disabled={!measures.includes(m) && (measures.length >= MOST_MEASURES || (!!unit && measure(m).unit !== unit))} onChange={(on) => toggle(m, on)} />)}
              </div>
            ))}
          </fieldset>
        </section>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex items-end gap-6 max-md:flex-wrap max-md:gap-4">
            <div className="w-56 max-md:w-full"><Select<Split> label="Grouped by" value={by} onChange={(v) => set('by', v)} options={splits.map((s) => ({ value: s, label: SPLITS[s] }))} /></div>
            <RadioGroup<Look> label="Shown as" value={show} onChange={(v) => set('show', v)} options={looks.map((l) => ({ value: l, label: LOOKS[l] }))} />
          </div>
          <Card title={card.title}>{measures.length ? <CardView key={seriesOf(measures).map((s) => s.key).join()} card={card} /> : <p className="py-10 text-center text-muted">Choose at least one figure.</p>}</Card>
        </div>
      </div>
    </ReportPage>
  );
}
