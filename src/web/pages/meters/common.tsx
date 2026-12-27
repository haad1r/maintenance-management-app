import { CalendarClock, Gauge } from 'lucide-react';
import type { Meter } from '@shared/contracts/meter';
import type { Kind } from '../../ui/detail/record';
import { Badge, IconTile } from '../../ui/display';

export const meterKind: Kind = { entity: 'meter', name: 'Meter', path: '/meters', resource: 'meters' };
export const meterTile = (m: Pick<Meter, 'pictures'>, size = 48) => <IconTile icon={Gauge} src={m.pictures[0]?.thumbnailUrl} size={size} />;
export const ReadingOverdue = () => <Badge className="border-danger/30 bg-danger-tint text-danger" icon={<CalendarClock size={13} aria-hidden />}>Reading Overdue</Badge>;
