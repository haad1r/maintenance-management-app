/** What other systems can be told about, as it happens. */
export const WEBHOOK_EVENTS = {
  'workorder.created': 'Work order created',
  'workorder.updated': 'Work order changed',
  'workorder.status_changed': 'Work order status changed',
  'workorder.deleted': 'Work order deleted',
  'request.created': 'Request created',
  'request.updated': 'Request changed',
  'request.approved': 'Request approved',
  'request.declined': 'Request declined',
  'request.deleted': 'Request deleted',
  'asset.status_changed': 'Asset status changed',
  'part.low_stock': 'Part is running low',
  'meter.reading_added': 'Meter reading recorded',
  'purchaseorder.approved': 'Purchase order approved',
  'purchaseorder.rejected': 'Purchase order rejected',
  'quote.approved': 'Quote approved',
  'quote.denied': 'Quote denied',
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;
export const WEBHOOK_EVENT_NAMES = Object.keys(WEBHOOK_EVENTS) as [WebhookEvent, ...WebhookEvent[]];

/** The event for an entry in the history, if there is one. */
export function eventOf(subjectType: string, verb: string): WebhookEvent | null {
  // The next one of a repeating work order is new work like any other.
  const name = `${subjectType}.${subjectType === 'workorder' && verb === 'repeated' ? 'created' : verb}`;
  return Object.hasOwn(WEBHOOK_EVENTS, name) ? (name as WebhookEvent) : null;
}
