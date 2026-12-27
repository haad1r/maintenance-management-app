import type { NotificationType } from './contracts/notification';
import type { WorkOrderStatus } from './contracts/workorder';

export const STATUS_LABEL: Record<WorkOrderStatus, string> = { open: 'Open', on_hold: 'On Hold', in_progress: 'In Progress', done: 'Done' };

/** For what nobody did, such as work made by an automation. */
const NOBODY = 'Someone';
/** A name someone gave from outside must not read like a colleague's. */
export const whoDid = (guest: string | null | undefined, name: string | undefined): string => (guest ? `${guest} (outside)` : (name ?? NOBODY));

interface About {
  type: NotificationType;
  who: string;
  title: string;
  number: number | null;
  detail: string;
}

/** One sentence about what happened, in the app and as an email's subject. */
export function sentence({ type, who, title, number, detail }: About): string {
  const what = `${number === null ? '' : `#${number} `}${title}`;
  switch (type) {
    case 'assigned': return who === NOBODY ? `You were assigned to ${what}` : `${who} assigned you to ${what}`;
    case 'mentioned': return title ? `${who} mentioned you in ${what}` : `${who} mentioned you`;
    case 'commented': return `${who} commented on ${what}`;
    case 'status_changed': return `${who} changed ${what} to ${STATUS_LABEL[detail as WorkOrderStatus]}`;
    case 'due_soon': return `${what} is due soon`;
    case 'overdue': return `${what} is overdue`;
    case 'request_new': return who === NOBODY ? `New request ${what}` : `${who} asked for ${what}`;
    case 'request_approved': return `${who} approved your request ${what}`;
    case 'request_declined': return `${who} declined your request ${what}`;
    case 'low_stock': return `${what} is running low`;
    case 'automation': return what;
    case 'order_approval': return `${who} asked you to approve purchase order ${what}`;
    case 'order_approved': return `${who} approved your purchase order ${what}`;
    case 'order_rejected': return `${who} rejected your purchase order ${what}`;
    case 'quote_approved': return `${who} approved quote ${what}`;
    case 'quote_denied': return `${who} denied quote ${what}`;
    case 'message': return title ? `${who} wrote in ${what}` : `${who} wrote to you`;
  }
}

/** The words that go with it, if any. */
export const quoted = ({ type, detail }: Pick<About, 'type' | 'detail'>): string => (type === 'status_changed' ? '' : detail);
