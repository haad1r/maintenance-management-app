import { CircleAlert, Cog } from 'lucide-react';
import type { Part } from '@shared/contracts/part';
import type { Kind } from '../../ui/detail/record';
import { Badge, IconTile } from '../../ui/display';

export const partKind: Kind = { entity: 'part', name: 'Part', path: '/parts', resource: 'parts' };
export const partTile = (p: Pick<Part, 'pictures'>, size = 48) => <IconTile icon={Cog} src={p.pictures[0]?.thumbnailUrl} size={size} />;
export const RestockBadge = () => <Badge className="border-warn/40 bg-warn-tint text-c-orange" icon={<CircleAlert size={13} aria-hidden />}>Needs Restock</Badge>;
