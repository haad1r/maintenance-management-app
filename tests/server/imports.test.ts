import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activity } from '../../src/server/db/schema/activity';
import { accounts } from '../../src/server/db/schema/auth';
import { webhookDeliveries } from '../../src/server/db/schema/integrations';
import { notifications } from '../../src/server/db/schema/notifications';
import { memberships } from '../../src/server/db/schema/org';
import { emailOutbox } from '../../src/server/db/schema/outbox';
import { workorders } from '../../src/server/db/schema/workorders';
import { minutesOf, momentOf, quantityOf } from '../../src/server/modules/imports/values';
import type { ImportKind, ImportResult } from '../../src/shared/imports';
import { matchColumns } from '../../src/shared/imports';
import { addMember, Client, makeOrg, testApp, type TestApp } from '../helpers/app';

let t: TestApp;
let admin: Client;
let orgs = 0;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  admin = await makeOrg(t, `Org ${++orgs}`);
});

const ok = (r: { status: number; body: any }, status = 200) => (expect(r.status, JSON.stringify(r.body)).toBe(status), r.body);
/** A file as text: one line for each row, with | between cells. */
const body = (kind: ImportKind, file: string, more: object = {}) => {
  const [headings, ...rows] = file.trim().split('\n').map((l) => l.split('|').map((c) => c.trim()));
  return { kind, rows, columns: matchColumns(kind, headings!), ...more };
};
const load = async (kind: ImportKind, file: string, more: object = {}, who = admin): Promise<ImportResult> => ok(await who.post('/imports', body(kind, file, more)));
const good = async (kind: ImportKind, file: string, more: object = {}) => {
  const r = await load(kind, file, more);
  expect(r.notes.filter((n) => n.kind === 'problem')).toEqual([]);
  return r;
};
const counts = ({ created, updated, unchanged }: ImportResult) => [created, updated, unchanged];
const problems = (r: ImportResult) => r.notes.filter((n) => n.kind === 'problem').map((n) => [n.line, n.text]);
const all = async (path: string, who = admin) => ok(await who.get(`${path}?limit=100`)).items as any[];
const named = async (path: string, name: string) => (await all(path)).find((r) => r.name === name || r.title === name);

describe('reading cells', () => {
  const at = (text: string, dayFirst = false) => momentOf(text, dayFirst, 'America/New_York');
  it('reads dates as they are written, in the time zone of the organization', () => {
    expect(at('04/05/2026')).toMatchObject({ date: '2026-04-05', time: null });
    expect(at('04/05/2026', true)).toMatchObject({ date: '2026-05-04', time: null });
    expect(at('25.4.26', true)).toMatchObject({ date: '2026-04-25' });
    expect(at('04/05/2026 3:07 PM')).toMatchObject({ date: '2026-04-05', time: '15:07', instant: new Date('2026-04-05T19:07:00Z') });
    expect(at('4/5/2026, 12:00:30 a.m.')).toMatchObject({ time: '00:00', instant: new Date('2026-04-05T04:00:30Z') });
    expect(at('2026-01-05 08:30')).toMatchObject({ instant: new Date('2026-01-05T13:30:00Z') });
    expect(at('2026-01-05T02:30:00.000Z')).toMatchObject({ date: '2026-01-04', time: '21:30' });
    expect(at('2026-01-05T02:30:00+0500')).toMatchObject({ instant: new Date('2026-01-04T21:30:00Z') });
  });
  it.each(['soon', '13/13/2026', '02/30/2026', '2026-04-05 25:00', '04/05/2026 13:00 PM', '0026-01-01', '04/05'])('does not guess at %s', (text) => expect(at(text)).toBeNull());
  it('reads times and quantities', () => {
    expect(['1h 30m', '1.5 hours', '1:30', '01:30:00', '90'].map(minutesOf)).toEqual([90, 90, 90, 90, 90]);
    expect(['', 'h', 'long'].map(minutesOf)).toEqual([null, null, null]);
    expect(['1,200', '0.125', '-1', '1,2', '0.1234', 'x'].map(quantityOf)).toEqual([1200, 0.125, null, null, null, null]);
  });
});

describe('who may import', () => {
  const file = 'Name\nHall';
  it('needs the right to manage the organization, and stays inside it', async () => {
    const member = await addMember(t, admin.orgId);
    expect((await member.post('/imports', body('locations', file))).status).toBe(403);
    expect((await member.post('/imports/check', body('locations', file))).status).toBe(403);
    await good('locations', 'ID|Name\n1|Hall');
    const other = await makeOrg(t, `Other ${orgs}`);
    expect(counts(await load('locations', 'ID|Name\n1|Hall', {}, other))).toEqual([1, 0, 0]);
    expect((await load('assets', 'Name|Location\nPump|Elsewhere', {}, other)).problems).toBe(1);
    expect(await all('/locations')).toHaveLength(1);
  });
  it('wants the required columns and at least one row', async () => {
    expect((await admin.post('/imports', { kind: 'locations', rows: [['x']], columns: {} })).body.error.fields.columns).toContain('Name');
    expect((await admin.post('/imports', { kind: 'locations', rows: [], columns: { name: 0 } })).status).toBe(422);
  });
});

describe('places', () => {
  const file = `
ID|Name|Parent Location|Address|Barcode
3|Closet|Main Building / Floor 1||
2|Floor 1|Main Building||F1
1|Main Building||1 Example Street|
5|Floor 1|Annex||
4|Annex|||`;

  it('checks without saving, then imports, with parents anywhere in the file', async () => {
    const checked = ok(await admin.post('/imports/check', body('locations', file)));
    expect(checked).toMatchObject({ created: 5, updated: 0, unchanged: 0, problems: 0 });
    expect(await all('/locations')).toHaveLength(0);
    expect(counts(await good('locations', file))).toEqual([5, 0, 0]);
    const closet = await named('/locations', 'Closet');
    expect(closet.path.map((p: any) => p.name)).toEqual(['Main Building', 'Floor 1']);
    expect(await named('/locations', 'Main Building')).toMatchObject({ address: '1 Example Street', parent: null, createdBy: { id: admin.userId } });
  });

  it('changes nothing the second time, whatever was renamed, and never doubles', async () => {
    await good('locations', file);
    expect(counts(await good('locations', file))).toEqual([0, 0, 5]);
    const closet = await named('/locations', 'Closet');
    ok(await admin.patch(`/locations/${closet.id}`, { version: closet.version, name: 'Broom Closet', description: 'Keep me' }));
    expect(counts(await good('locations', file))).toEqual([0, 1, 4]);
    expect(await named('/locations', 'Closet')).toMatchObject({ id: closet.id, description: 'Keep me' });
    // Empty cells take nothing away.
    expect(counts(await good('locations', 'ID|Name|Address|Parent Location|Barcode\n2|Floor 1|||'))).toEqual([0, 0, 1]);
    expect((await all('/locations')).find((l) => l.code === 'F1').parent.name).toBe('Main Building');
  });

  it('works without IDs too, telling places apart by where they are', async () => {
    const plainFile = 'Name|Parent Location\nA|\nB|\nRestroom|A\nRestroom|B';
    await good('locations', plainFile);
    expect(counts(await good('locations', plainFile))).toEqual([0, 0, 4]);
    expect(problems(await load('locations', 'Name|Address\nRestroom|x'))[0]).toEqual([2, expect.stringContaining('Several here are called')]);
    expect(problems(await load('locations', 'Name\nNew\nNew'))).toEqual([[3, expect.stringContaining('same name as line 2')]]);
  });

  it('takes over a record made by hand, by barcode or name', async () => {
    const hall = ok(await admin.post('/locations', { name: 'Hall' }), 201);
    const store = ok(await admin.post('/locations', { name: 'Old name', code: 'S1' }), 201);
    expect(counts(await good('locations', 'ID|Name|Barcode\n1|hall|\n2|Store|S1'))).toEqual([0, 2, 0]);
    expect((await all('/locations')).map((l) => [l.id, l.name]).sort()).toEqual([[hall.id, 'hall'], [store.id, 'Store']].sort());
    // With an ID of its own, the next of that name is another place.
    expect(counts(await good('locations', 'ID|Name\n3|hall'))).toEqual([1, 0, 0]);
  });

  it('leaves deleted places deleted', async () => {
    await good('locations', file);
    const annex = await named('/locations', 'Annex');
    ok(await admin.del(`/locations/${annex.id}`, { children: 'reparent' }));
    const again = await good('locations', file);
    expect(counts(again)).toEqual([0, 0, 4]);
    expect(again.notes.map((n) => [n.line, n.kind])).toEqual([[5, 'warning'], [6, 'warning']]);
    expect(await named('/locations', 'Annex')).toBeUndefined();
    const left = ok(await admin.post('/locations', { name: 'Gone' }), 201);
    ok(await admin.del(`/locations/${left.id}`));
    expect(counts(await good('locations', 'Name\nGone'))).toEqual([0, 0, 0]);
  });

  it('refuses loops, unknown parents and taken codes, and then saves nothing at all', async () => {
    ok(await admin.post('/assets', { name: 'Boiler', code: 'B1' }), 201);
    const r = await load('locations', 'ID|Name|Parent Location|Parent ID|Barcode\n1|Fine|||\n2|X|Y||\n3|Y|X||\n4|Z|Nowhere||\n5|Self||5|\n6|Coded|||B1\n6|Twice|||\n7||||');
    expect(problems(r).map(([line]) => line)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(counts(r)).toEqual([0, 0, 0]);
    expect(await all('/locations')).toHaveLength(0);
  });
  it('finds a loop through a record that is not in the file', async () => {
    const a = ok(await admin.post('/locations', { name: 'A' }), 201);
    ok(await admin.post('/locations', { name: 'B', parentId: a.id }), 201);
    expect(problems(await load('locations', 'Name|Parent Location\nA|B'))).toHaveLength(1);
  });
  it('lets two records swap their codes', async () => {
    await good('locations', 'ID|Name|Barcode\n1|A|one\n2|B|two');
    expect(counts(await good('locations', 'ID|Name|Barcode\n1|A|two\n2|B|one'))).toEqual([0, 2, 0]);
    expect(await named('/locations', 'A')).toMatchObject({ code: 'two' });
  });
});

describe('assets and vendors', () => {
  it('brings assets with parents, locations, types and vendors, which are made when missing', async () => {
    await good('locations', 'Name|Parent Location\nMain|\nRoof|Main\nAnnex|\nRoof|Annex');
    await good('vendors', 'ID|Name|Contact Name|Contact Email\nv1|Example Air|Desk|desk@example.com');
    const file = 'ID|Name|Parent Asset|Location|Year|Asset Types|Vendors\n2|Fan|Unit|Main / Roof|2019|HVAC, Motor|Example Air; New, Inc.\n1|Unit||Annex / Roof|||';
    const first = await good('assets', file);
    expect(first.notes).toEqual([{ line: 2, kind: 'warning', text: expect.stringContaining('New, Inc.') }]);
    expect(await named('/assets', 'Fan')).toMatchObject({ year: 2019, types: ['HVAC', 'Motor'], parent: { name: 'Unit' }, location: { name: 'Roof' }, vendors: [{ name: 'Example Air' }, { name: 'New, Inc.' }], status: { status: 'online' } });
    const again = await good('assets', file);
    expect([counts(again), again.notes]).toEqual([[0, 0, 2], []]);
    const fan = await named('/assets', 'Fan');
    expect(ok(await admin.get(`/assets/${fan.id}/status`)).items).toMatchObject([{ status: 'online' }]);
  });
  it('names what is wrong with a row', async () => {
    const r = await load('assets', 'Name|Location|Year\nA|Nowhere|\nB||19\nC||');
    expect(problems(r)).toEqual([[2, expect.stringContaining('Nowhere')], [3, expect.stringContaining('four-digit year')]]);
    expect(await all('/vendors')).toHaveLength(0);
  });
  it('fills in a contact and keeps the others', async () => {
    const v = ok(await admin.post('/vendors', { name: 'Example Air', contacts: [{ name: 'Other', phone: '555-0100' }] }), 201);
    const file = 'Name|Contact Name|Contact Email|Contact Phone\nExample Air|Desk|desk@example.com|\n';
    expect(counts(await good('vendors', file))).toEqual([0, 1, 0]);
    expect(counts(await good('vendors', file))).toEqual([0, 0, 1]);
    await good('vendors', 'Name|Contact Name|Contact Email|Contact Phone\nExample Air||desk@example.com|555-0101');
    expect(ok(await admin.get(`/vendors/${v.id}`)).contacts).toEqual([{ name: 'Other', role: '', email: '', phone: '555-0100' }, { name: 'Desk', role: '', email: 'desk@example.com', phone: '555-0101' }]);
    expect((await load('vendors', 'Name|Contact Email\nX|not an email')).problems).toBe(1);
  });
});

describe('parts', () => {
  const file = `
ID|Name|Location|Quantity|Minimum Quantity|Area|Unit Cost|Part Types
p1|Filter|Store|12|5|Shelf 2|$1,250.50|HVAC
p1|Filter|Van|3||||
p2|Belt|Store|0|1|||`;
  beforeEach(() => good('locations', 'Name\nStore\nVan'));

  it('puts several rows of one part together, and its stock adds up', async () => {
    expect(counts(await good('parts', file))).toEqual([2, 0, 0]);
    const filter = await named('/parts', 'Filter');
    expect(filter).toMatchObject({ quantity: 15, unitCostCents: 125050, types: ['HVAC'] });
    expect(filter.stock.map((s: any) => [s.location.name, s.quantity, s.minimum, s.area])).toEqual([['Store', 12, 5, 'Shelf 2'], ['Van', 3, null, '']]);
    expect(counts(await good('parts', file))).toEqual([0, 0, 2]);

    const changed = await good('parts', file.replace('|12|', '|10|'));
    expect(counts(changed)).toEqual([0, 1, 1]);
    expect(changed.notes[0]).toMatchObject({ line: 2, kind: 'warning' });
    const moves = ok(await admin.get(`/parts/${filter.id}/moves`)).items;
    expect(moves.map((m: any) => [m.location.name, m.change, m.after, m.reason])).toEqual([['Store', -2, 10, 'adjusted'], ['Van', 3, 3, 'initial'], ['Store', 12, 12, 'initial']]);
  });
  it('says what is wrong', async () => {
    const r = await load('parts', 'ID|Name|Location|Quantity|Unit Cost\n1|A|Store|1|\n1|A|store|2|\n1|Other|Van||\n2|B||4|\n3|C|Attic|1|\n4|D|Store|-1|\n5|E|||12,5');
    expect(problems(r).map(([line]) => line)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(await all('/parts')).toHaveLength(0);
  });
});

describe('people', () => {
  it('adds them active, without a password or an email, and never with more than the importer has', async () => {
    const file = 'ID|Full Name|Email|Role|Teams|Hourly Rate\nu1|Sam Example|Sam@Example.com|Full User|Grounds, Night|25\nu2|Alex Example|alex@example.com|Limited Technician||';
    const r = await good('users', file);
    expect(counts(r)).toEqual([2, 0, 0]);
    expect(r.notes.map((n) => n.text).join()).toContain('Alex Example becomes Requester Only');
    const people = await all('/people');
    const sam = people.find((p) => p.name === 'Sam Example');
    expect(sam).toMatchObject({ email: 'sam@example.com', active: true, hourlyRateCents: 2500, role: { name: 'Full User' } });
    expect(sam.teams.map((x: any) => x.name)).toEqual(['Grounds', 'Night']);
    expect(await t.db.$count(accounts, eq(accounts.userId, sam.id))).toBe(0);
    expect(await t.db.$count(emailOutbox, eq(emailOutbox.to, 'sam@example.com'))).toBe(0);
    expect(counts(await good('users', file))).toEqual([0, 0, 2]);
  });
  it('never changes the role, name or email of someone who is here', async () => {
    const member = await addMember(t, admin.orgId, 'requester', { name: 'Jo Example' });
    const r = await good('users', `Full Name|Email|Role|Teams\nSomeone Else|${member.email}|Administrator|Grounds`);
    expect(counts(r)).toEqual([0, 1, 0]);
    const jo = (await all('/people')).find((p) => p.id === member.userId);
    expect(jo).toMatchObject({ name: 'Jo Example', role: { name: 'Requester Only' }, teams: [{ name: 'Grounds' }] });
  });
  it('refuses a role with more rights than the importer has', async () => {
    const role = ok(await admin.post('/roles', { name: 'Office', permissions: ['org.manage', 'people.view', 'people.manage', 'request.view', 'request.create', 'request.edit_own', 'request.delete_own'] }), 201);
    const clerk = await addMember(t, admin.orgId, 'requester');
    await t.db.update(memberships).set({ roleId: role.id }).where(eq(memberships.userId, clerk.userId));
    const r = await load('users', 'Full Name|Email|Role\nMe Too|too@example.com|Administrator\nFine|fine@example.com|Office', {}, clerk);
    expect(problems(r)).toEqual([[2, expect.stringContaining('cannot give the role')]]);
    expect((await clerk.post('/imports', body('locations', 'Name\nHall'))).status).toBe(403);
    expect((await clerk.post('/imports', body('users', 'Full Name|Email|Hourly Rate\nA|a@example.com|5'))).status).toBe(403);
  });
  it('leaves out who was deactivated or has an account elsewhere, and names mistakes', async () => {
    const gone = await addMember(t, admin.orgId);
    await t.db.update(memberships).set({ status: 'deactivated' }).where(eq(memberships.userId, gone.userId));
    const other = await makeOrg(t, `Elsewhere ${orgs}`);
    const r = await good('users', `Full Name|Email\nGone|${gone.email}\nOther|${other.email}`);
    expect([counts(r), r.warnings]).toEqual([[0, 0, 0], 2]);
    expect(problems(await load('users', 'Full Name|Email\nA|no email\nB|b@example.com\nB|B@example.com\n|c@example.com')).map(([l]) => l)).toEqual([2, 4, 5]);
  });
});

describe('work orders', () => {
  beforeEach(async () => {
    await good('locations', 'Name\nHall');
    await good('assets', 'Name|Location\nPump|Hall');
  });
  const file = `
Work Order ID|Title|Status|Priority|Work Type|Location|Asset|Assigned To|Categories|Estimated Time|Due Date|Created On|Created By|Completed On|Completed By
#1200|Change filter|Done|High|Preventive|Hall|Pump|Sam Example|HVAC|1h 30m|01/20/2025 12:00 AM|01/05/2025 9:00 AM|Sam Example|01/19/2025 4:30 PM|Sam Example
1201|Paint wall|IN_PROGRESS|||Hall||Nobody Known||45|02/01/2027 2:00 PM|01/06/2025|||`;

  it('keeps number, dates, status and completion, and goes on counting', async () => {
    const sam = await addMember(t, admin.orgId, 'full_user', { name: 'Sam Example' });
    const r = await good('workorders', file);
    expect(counts(r)).toEqual([2, 0, 0]);
    expect(r.notes.map((n) => n.text).join()).toContain('Nobody Known');
    const filter = (await all('/workorders')).find((w) => w.number === 1200);
    const row = (await t.db.select().from(workorders).where(and(eq(workorders.organizationId, admin.orgId), eq(workorders.number, 1200))))[0]!;
    expect(row).toMatchObject({ status: 'done', priority: 'high', workType: 'preventive', estimatedMinutes: 90, dueDate: '2025-01-20', dueTime: null, createdBy: sam.userId, completedBy: sam.userId });
    expect([row.createdAt, row.completedAt]).toEqual([new Date('2025-01-05T14:00:00Z'), new Date('2025-01-19T21:30:00Z')]);
    expect(filter).toMatchObject({ asset: { name: 'Pump' }, assignees: [{ name: 'Sam Example' }], categories: [{ name: 'HVAC' }] });
    const paint = await named('/workorders', 'Paint wall');
    expect(paint).toMatchObject({ number: 1201, status: 'in_progress', dueDate: '2027-02-01', dueTime: '14:00', createdBy: null });
    expect(ok(await admin.post('/workorders', { title: 'Next' }), 201).number).toBe(1202);

    expect(counts(await good('workorders', file))).toEqual([0, 0, 2]);
    expect(ok(await admin.get(`/workorders/${paint.id}/feed`)).items).toMatchObject([{ verb: 'imported', changes: {} }]);
  });

  it('refuses a number that other work has, and leaves deleted work deleted', async () => {
    ok(await admin.post('/workorders', { title: 'Made here' }), 201);
    expect(problems(await load('workorders', 'ID|Title\n1|From there\n2|Fine'))).toEqual([[2, expect.stringContaining('Made here')]]);
    await good('workorders', 'ID|Title\n2|Fine');
    ok(await admin.del(`/workorders/${(await named('/workorders', 'Fine')).id}`));
    const r = await good('workorders', 'ID|Title\n2|Fine');
    expect([counts(r), r.warnings]).toEqual([[0, 0, 0], 1]);
  });

  it('gives numbers where there are none, once', async () => {
    const plainFile = 'Title|Created On\nA|2025-01-01\nA|2025-01-01\nB|2025-01-02';
    await good('workorders', plainFile);
    expect((await all('/workorders')).map((w) => w.number).sort()).toEqual([1, 2, 3]);
    expect(counts(await good('workorders', plainFile))).toEqual([0, 0, 3]);
  });

  it('is strict about new work and lenient about history', async () => {
    const r = await load('workorders', 'ID|Title|Status|Location|Due Date|Created On\n5|A|Open|Nowhere||\n6|B|Done|Nowhere||01/02/2025\n7|C|Sleeping||soon|\n5|Twice|||');
    expect(problems(r).map(([l]) => l).sort()).toEqual([2, 4, 4, 5].sort());
    expect(r.notes.filter((n) => n.kind === 'warning').map((n) => n.line)).toEqual([3, 3]);
  });
  it('reads the day first when asked', async () => {
    await good('workorders', 'ID|Title|Due Date\n5|A|04/05/2026', { dayFirst: true });
    expect(await named('/workorders', 'A')).toMatchObject({ dueDate: '2026-05-04' });
  });
});

describe('what an import sets off', () => {
  it('writes one entry for each record and one event in all, and tells nobody', async () => {
    const member = await addMember(t, admin.orgId, 'full_user', { name: 'Sam Example' });
    ok(await admin.post('/webhooks', { name: 'Hook', url: 'https://hooks.example.com/x', events: ['workorder.created', 'workorder.updated'] }), 201);
    const heard: any[] = [];
    const stop = t.app.events.add({ orgId: admin.orgId, userId: admin.userId, send: (e) => heard.push(e), close: () => {} });
    const here = and(eq(activity.organizationId, admin.orgId), eq(activity.verb, 'imported'));
    ok(await admin.post('/imports/check', body('workorders', 'ID|Title|Assigned To\n1|A|Sam Example\n2|B|Sam Example')));
    expect([heard.length, await t.db.$count(activity, here)]).toEqual([0, 0]);
    await good('workorders', 'ID|Title|Assigned To\n1|A|Sam Example\n2|B|Sam Example');
    expect(heard).toEqual([{ type: 'imported', subjectType: 'workorder', subjectId: admin.orgId }]);
    expect(await t.db.$count(activity, here)).toBe(2);
    expect(await t.db.$count(notifications, eq(notifications.userId, member.userId))).toBe(0);
    expect(await t.db.$count(webhookDeliveries)).toBe(0);
    await good('workorders', 'ID|Title|Assigned To\n1|A|Sam Example\n2|B|Sam Example');
    expect([heard.length, await t.db.$count(activity, here)]).toEqual([1, 2]);
    stop();
  });

  it('takes 20,000 rows', async () => {
    const rows = Array.from({ length: 20_000 }, (_, n) => [String(n + 1), `Place ${n + 1}`, n ? String(Math.ceil(n / 10)) : '', `C${n}`]);
    const send = async () => ok(await admin.post('/imports', { kind: 'locations', rows, columns: { externalId: 0, name: 1, parentId: 2, code: 3 } }));
    expect(await send()).toMatchObject({ created: 20_000, problems: 0 });
    expect(await send()).toMatchObject({ unchanged: 20_000 });
  }, 90_000);
  it('saves more work with links than one statement can hold', async () => {
    const rows = Array.from({ length: 3_000 }, (_, n) => [String(n + 1), `Work ${n + 1}`, 'Done', '01/02/2025', '01/03/2025', 'HVAC, Electric', 'Grounds']);
    const send = async () => ok(await admin.post('/imports', { kind: 'workorders', rows, columns: { number: 0, title: 1, status: 2, createdAt: 3, completedAt: 4, categories: 5, teams: 6 } }));
    expect(await send()).toMatchObject({ created: 3_000, problems: 0 });
    expect(await send()).toMatchObject({ unchanged: 3_000 });
  }, 90_000);
});

it('someone brought over sets a password of their own, and then signs in', async () => {
  const email = `robin${orgs}@example.com`;
  await good('users', `Name|Email|Role\nRobin|${email}|Requester`);
  const robin = new Client(t.app);
  ok(await robin.post('/api/auth/request-password-reset', { email }));
  await expect.poll(async () => (await t.db.select().from(emailOutbox).where(eq(emailOutbox.to, email))).length).toBe(1);
  const [mail] = await t.db.select().from(emailOutbox).where(eq(emailOutbox.to, email));
  const token = /token=([^&\s]+)/.exec(mail!.text)![1];
  ok(await robin.post('/api/auth/reset-password', { token, newPassword: 'a brand new password' }));
  ok(await robin.signIn(email, 'a brand new password'));
  expect(ok(await robin.get('/me')).user.name).toBe('Robin');
});
