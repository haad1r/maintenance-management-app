import { hashPassword } from 'better-auth/crypto';
import { sql } from 'drizzle-orm';
import { createAsset, setAssetStatus } from '../../shared/contracts/asset';
import { createCategory } from '../../shared/contracts/category';
import { createComment } from '../../shared/contracts/comment';
import { createLocation } from '../../shared/contracts/location';
import { createTeam } from '../../shared/contracts/people';
import { createVendor } from '../../shared/contracts/vendor';
import { createWorkOrder, type WorkOrderStatus } from '../../shared/contracts/workorder';
import { type Ctx, loadContext } from '../core/context';
import type { Db } from '../db/client';
import { accounts, users } from '../db/schema/auth';
import { memberships, organizations } from '../db/schema/org';
import { roles } from '../db/schema/roles';
import { addAsset, changeAssetStatus } from '../modules/assets/service';
import { createOrganization } from '../modules/auth/setup';
import { addCategory } from '../modules/categories/service';
import { addComment } from '../modules/comments/service';
import { addLocation } from '../modules/locations/service';
import { addTeam } from '../modules/teams/service';
import { addVendor } from '../modules/vendors/service';
import { addWorkOrder, changeWorkOrderStatus } from '../modules/workorders/service';
import { addCustomerSamples } from './sample-customers';
import { addLibrarySamples, quiet } from './sample-library';
import { addRequestSamples } from './sample-requests';
import { addPlanningSamples } from './sample-planning';
import { addReportSamples } from './sample-reports';
import { addStockSamples } from './sample-stock';

// Everything here is invented. No real person, company or building is described.

export const SAMPLE_EMAIL = 'sam@example.com';
/** Known to everyone, which is why sample data is never added to a live database. */
export const SAMPLE_PASSWORD = 'sample password';

const DAY = 86_400_000;

const PEOPLE = [
  ['Sam Sample', SAMPLE_EMAIL, 'administrator'],
  ['Alex Rivers', 'alex@example.com', 'administrator'],
  ['Jordan Lake', 'jordan@example.com', 'full_user'],
  ['Taylor Brooks', 'taylor@example.com', 'full_user'],
  ['Morgan Hill', 'morgan@example.com', 'full_user'],
  ['Casey Field', 'casey@example.com', 'full_user'],
  ['Riley Stone', 'riley@example.com', 'requester'],
  ['Jamie Woods', 'jamie@example.com', 'requester'],
] as const;

const TEAMS = [
  ['Facilities', 'Looks after the building and its equipment.', 'blue', [0, 2, 3]],
  ['Events', 'Prepares rooms before gatherings and clears them after.', 'orange', [1, 4]],
  ['Grounds', 'Parking, gardens and everything outdoors.', 'green', [5, 3]],
] as const;

/** Each place with what is inside it. Thirty in all. */
const PLACES: Record<string, Record<string, string[]>> = {
  'Main Building': {
    'Ground Floor': ['Lobby', 'Main Hall', 'Kitchen', 'Dining Room', 'Coat Room', 'Restroom A', 'Restroom B'],
    'Upper Floor': ['Classroom 1', 'Classroom 2', 'Classroom 3', 'Library', 'Office', 'Meeting Room'],
    Basement: ['Boiler Room', 'Electrical Room', 'Storage Room'],
  },
  Annex: { 'Youth Center': ['Game Room', 'Workshop'], 'Guest Suite': [] },
  Grounds: { 'Parking Lot': [], Garden: [], Playground: [], 'Storage Shed': [] },
};

const CATEGORIES = [
  ['Plumbing', 'droplet', 'blue'],
  ['Electrical', 'zap', 'yellow'],
  ['Heating and Cooling', 'fan', 'teal'],
  ['Cleaning', 'brush-cleaning', 'green'],
  ['Safety', 'shield-check', 'red'],
  ['Inspection', 'clipboard-check', 'purple'],
  ['Grounds', 'trees', 'green'],
  ['Event Setup', 'users', 'orange'],
  ['Damage', 'triangle-alert', 'red'],
  ['Painting', 'paintbrush', 'pink'],
] as const;

const VENDORS = [
  ['Blue Heron Plumbing', 'blue', 'Plumber'],
  ['Bright Spark Electric', 'yellow', 'Electrician'],
  ['Northwind Heating & Cooling', 'teal', 'Contractor'],
  ['Evergreen Landscaping', 'green', 'Landscaper'],
  ['Safe Harbor Fire Protection', 'red', 'Inspector'],
  ['Clearview Cleaning Supply', 'purple', 'Supplier'],
  ['Copper Kettle Appliance Repair', 'orange', 'Contractor'],
  ['Level Best Elevators', 'grey', 'Contractor'],
] as const;

/** name, type, place, how much it matters, the thing it belongs to, vendor */
const ASSETS = [
  ['Boiler', 'Heating', 'Boiler Room', 'critical', null, 2],
  ['Circulation Pump', 'Heating', 'Boiler Room', 'important', 'Boiler', 2],
  ['Rooftop Unit 1', 'Cooling', 'Main Hall', 'critical', null, 2],
  ['Rooftop Unit 2', 'Cooling', 'Upper Floor', 'important', null, 2],
  ['Walk-in Cooler', 'Kitchen', 'Kitchen', 'critical', null, 6],
  ['Dishwasher', 'Kitchen', 'Kitchen', 'important', null, 6],
  ['Range Hood', 'Kitchen', 'Kitchen', 'normal', null, 6],
  ['Main Electrical Panel', 'Electrical', 'Electrical Room', 'critical', null, 1],
  ['Backup Generator', 'Electrical', 'Storage Shed', 'important', null, 1],
  ['Fire Alarm Panel', 'Safety', 'Lobby', 'critical', null, 4],
  ['Elevator', 'Access', 'Lobby', 'critical', null, 7],
  ['Water Heater', 'Plumbing', 'Boiler Room', 'important', null, 0],
  ['Sound System', 'Audio', 'Main Hall', 'normal', null, null],
  ['Wireless Microphones', 'Audio', 'Main Hall', 'normal', 'Sound System', null],
  ['Riding Mower', 'Grounds', 'Storage Shed', 'normal', null, 3],
] as const;

type Job = readonly [title: string, place: string, category: number, priority: 'none' | 'low' | 'medium' | 'high', team: number, asset?: string];
/** Thirty jobs, each of which comes up twice over the four months. */
const JOBS: Job[] = [
  ['Fix dripping tap', 'Restroom A', 0, 'medium', 0],
  ['Replace hallway light bulbs', 'Upper Floor', 1, 'low', 0],
  ['Test fire alarm', 'Lobby', 4, 'high', 0, 'Fire Alarm Panel'],
  ['Set up chairs for community dinner', 'Main Hall', 7, 'medium', 1],
  ['Mow lawn and trim edges', 'Garden', 6, 'low', 2, 'Riding Mower'],
  ['Change air filters', 'Upper Floor', 2, 'medium', 0, 'Rooftop Unit 2'],
  ['Unblock kitchen sink', 'Kitchen', 0, 'high', 0],
  ['Deep clean dining room', 'Dining Room', 3, 'none', 1],
  ['Inspect boiler', 'Boiler Room', 5, 'high', 0, 'Boiler'],
  ['Touch up paint in lobby', 'Lobby', 9, 'low', 0],
  ['Check cooler temperature', 'Kitchen', 5, 'high', 0, 'Walk-in Cooler'],
  ['Repair loose door handle', 'Classroom 2', 8, 'medium', 0],
  ['Sweep parking lot', 'Parking Lot', 6, 'none', 2],
  ['Replace microphone batteries', 'Main Hall', 7, 'low', 1, 'Wireless Microphones'],
  ['Elevator stops between floors', 'Lobby', 8, 'high', 0, 'Elevator'],
  ['Restock restroom supplies', 'Restroom B', 3, 'none', 1],
  ['Run generator for thirty minutes', 'Storage Shed', 5, 'medium', 0, 'Backup Generator'],
  ['Clean range hood filters', 'Kitchen', 3, 'medium', 1, 'Range Hood'],
  ['Patch crack in walkway', 'Garden', 8, 'medium', 2],
  ['Reset tripped breaker', 'Electrical Room', 1, 'high', 0, 'Main Electrical Panel'],
  ['Arrange tables for workshop', 'Workshop', 7, 'low', 1],
  ['Inspect playground equipment', 'Playground', 4, 'high', 2],
  ['Dishwasher leaves water on floor', 'Kitchen', 0, 'high', 0, 'Dishwasher'],
  ['Wash windows', 'Library', 3, 'low', 1],
  ['Meeting room is too cold', 'Meeting Room', 2, 'medium', 0, 'Rooftop Unit 1'],
  ['Check exit signs', 'Ground Floor', 4, 'high', 0],
  ['Flush water heater', 'Boiler Room', 0, 'medium', 0, 'Water Heater'],
  ['Tidy storage room', 'Storage Room', 3, 'none', 1],
  ['Repaint parking lines', 'Parking Lot', 9, 'low', 2],
  ['Replace broken ceiling tile', 'Classroom 1', 8, 'medium', 0],
];
const ROUTINE = /^(Test|Set up|Mow|Change|Deep clean|Inspect|Check|Sweep|Restock|Run|Clean|Wash|Flush|Tidy|Arrange)/;

/** Fills an empty database through the same services the app uses, as if months of work had happened. */
export async function seedSample(db: Db, now: Date): Promise<void> {
  if ((await db.$count(organizations)) > 0) {
    throw new Error('This database already holds an organization, so no sample data was added. To start again, stop the app and delete the ".data" folder. That removes everything in it.');
  }
  const start = new Date(now.getTime() - 122 * DAY);
  // All or nothing: a half-filled database could be neither used nor filled again.
  await db.transaction(async (tx) => {
    await fill(tx as Db, now, start);
    await addRequestSamples(tx as Db, now);
    await quiet(tx as Db, now, 0);
    await addLibrarySamples(tx as Db, now);
    await addStockSamples(tx as Db, now);
    await addPlanningSamples(tx as Db, now);
    await addReportSamples(tx as Db, now);
    await addCustomerSamples(tx as Db, now);
  });
}

async function fill(db: Db, now: Date, start: Date) {
  const { organizationId, userId: sam } = await createOrganization(db, { org: 'Harbor Community Center', name: PEOPLE[0][0], email: PEOPLE[0][1] }, start);
  const ids = [sam];
  const made = await db.select().from(roles);
  for (const [name, email, preset] of PEOPLE.slice(1)) {
    const id = crypto.randomUUID();
    await db.insert(users).values({ id, name, email, emailVerified: true });
    await db.insert(memberships).values({ organizationId, userId: id, roleId: made.find((r) => r.preset === preset)!.id, status: 'active', createdAt: start });
    ids.push(id);
  }
  const password = await hashPassword(SAMPLE_PASSWORD);
  await db.insert(accounts).values(ids.map((userId) => ({ id: crypto.randomUUID(), accountId: userId, providerId: 'credential', userId, password })));
  await db.execute(sql`update ${organizations} set address = '100 Example Street'`);

  /** Acts as one of the people above, at a moment in the past. */
  const contexts = await Promise.all(ids.map((id) => loadContext({ db, clock: { now: () => start } }, id)));
  const as = (person: number, at: Date = start): Ctx => ({ ...contexts[person]!, now: () => at });

  const teams: string[] = [];
  for (const [name, description, colour, members] of TEAMS) {
    teams.push((await addTeam(as(0), createTeam.parse({ name, description, colour, members: members.map((m, i) => ({ userId: ids[m], isAdmin: i === 0 })) }))).id);
  }

  const places = new Map<string, string>();
  const place = async (name: string, parentId: string | null) => {
    const { id } = await addLocation(as(0), createLocation.parse({ name, parentId, ...(parentId ? {} : { address: '100 Example Street' }) }));
    places.set(name, id);
    return id;
  };
  for (const [site, areas] of Object.entries(PLACES)) {
    const siteId = await place(site, null);
    for (const [area, rooms] of Object.entries(areas)) {
      const areaId = await place(area, siteId);
      for (const room of rooms) await place(room, areaId);
    }
  }

  const categories: string[] = [];
  for (const [name, icon, colour] of CATEGORIES) categories.push((await addCategory(as(0), createCategory.parse({ name, icon, colour }))).id);

  const vendors: string[] = [];
  for (const [i, [name, colour, type]] of VENDORS.entries()) {
    const contacts = [{ name: 'Front Desk', role: 'Bookings', email: `office${i + 1}@example.com`, phone: `555-01${String(i + 10)}` }];
    vendors.push((await addVendor(as(1), createVendor.parse({ name, colour, types: [type], contacts }))).id);
  }

  const assets = new Map<string, string>();
  for (const [i, [name, type, where, criticality, parent, vendor]] of ASSETS.entries()) {
    const { id } = await addAsset(as(2), createAsset.parse({
      name, criticality, types: [type], locationId: places.get(where), parentId: parent ? assets.get(parent) : null, teamIds: [teams[name === 'Riding Mower' ? 2 : 0]],
      vendorIds: vendor === null ? [] : [vendors[vendor]], manufacturer: 'Example Works', model: `EX-${100 + i * 7}`, serialNumber: `SAMPLE-${String(i + 1).padStart(4, '0')}`, year: 2012 + (i % 12),
    }));
    assets.set(name, id);
  }
  const status = (asset: string, daysAgo: number, change: object) => changeAssetStatus(as(2, new Date(now.getTime() - daysAgo * DAY)), assets.get(asset)!, setAssetStatus.parse(change));
  await status('Rooftop Unit 1', 40, { status: 'offline', downtimeType: 'planned', reason: 'Seasonal service' });
  await status('Rooftop Unit 1', 38, { status: 'online' });
  await status('Dishwasher', 3, { status: 'offline', downtimeType: 'unplanned', reason: 'Leak', note: 'Waiting for a new door seal.' });

  for (let i = 0; i < 60; i++) {
    const [title, where, category, priority, team, asset] = JOBS[i % JOBS.length]!;
    const created = new Date(start.getTime() + (i + 1) * 2 * DAY - (i % 5) * 3_600_000);
    const due = new Date(created.getTime() + (3 + (i % 6)) * DAY);
    const workers = TEAMS[team]![3];
    const worker = workers[i % workers.length]!;
    const isRoutine = ROUTINE.test(title);
    const wo = await addWorkOrder(as(i % 3 === 0 ? 1 : 2, created), createWorkOrder.parse({
      title, priority, locationId: places.get(where), assetId: asset ? assets.get(asset) : null, categoryIds: [categories[category]], workType: isRoutine ? 'preventive' : 'reactive',
      description: isRoutine ? 'Note anything unusual in a comment, with a picture if you can.' : 'Please look at this and say what is needed.',
      assigneeIds: [ids[worker]], teamIds: i % 2 ? [teams[team]] : [], estimatedMinutes: 30 * (1 + (i % 4)),
      dueDate: due.toISOString().slice(0, 10), dueTime: i % 4 === 0 ? '17:00' : null,
    }));
    // Older work is finished, apart from a few that were left behind; newer work is at every stage.
    const steps: WorkOrderStatus[] = i < 46 ? (i % 15 === 7 ? ['in_progress', 'on_hold'] : ['in_progress', 'done']) : i < 54 ? [['in_progress'], ['on_hold'], []][i % 3] as WorkOrderStatus[] : [];
    const hours = [5, 20 + (i % 7) * 12];
    for (const [n, step] of steps.entries()) {
      const at = new Date(Math.min(created.getTime() + hours[n]! * 3_600_000, now.getTime()));
      await changeWorkOrderStatus(as(worker, at), wo.id, step);
      if (step === 'on_hold') await addComment(as(worker, at), wo.id, createComment.parse({ body: 'Waiting for a part. I will carry on when it arrives.' }));
      if (step === 'done' && i % 4 === 1) await addComment(as(worker, at), wo.id, createComment.parse({ body: 'All finished. Nothing else needed.' }));
    }
  }
}
