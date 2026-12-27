import { afterAll, beforeAll, expect, test } from 'vitest';
import { addMember, makeOrg, testApp, type Client, type TestApp } from '../helpers/app';
import { png, upload } from '../helpers/files';

let t: TestApp;
let a: Client;
let staff: Client;
beforeAll(async () => {
  t = await testApp();
  a = await makeOrg(t, 'A');
  staff = await addMember(t, a.orgId, 'full_user', { name: 'Sam Staff' });
});
afterAll(() => t?.close());

const made = async (url: string, body: object, c = a) => {
  const res = await c.post(url, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
};
const procedure = () => made('/procedures', { name: 'Filter change', items: [{ id: 'a', type: 'checkbox', label: 'Changed' }], publish: true });

async function full() {
  const refs = {
    location: await made('/locations', { name: 'Boiler room' }), asset: await made('/assets', { name: 'Boiler', types: ['Heating'] }), category: await made('/categories', { name: `C${Math.random()}` }),
    vendor: await made('/vendors', { name: 'Boilers Inc' }), team: await made('/teams', { name: `Heat ${Math.random()}` }), relevant: await made('/teams', { name: `Office ${Math.random()}` }), procedure: await procedure(),
  };
  const picture = (await upload(t, a, 'p.png', await png())).body;
  const template = await made('/templates', {
    name: 'Change the filter', description: 'Use a G4 filter', estimatedMinutes: 30, workType: 'preventive', priority: 'low', locationId: refs.location.id, assetId: refs.asset.id, procedureId: refs.procedure.id,
    assigneeIds: [staff.userId], teamIds: [refs.team.id], relevantTeamIds: [refs.relevant.id], categoryIds: [refs.category.id], vendorIds: [refs.vendor.id], pictures: [picture.id], hidden: ['description'], required: ['location'],
  });
  return { refs, picture, template };
}

test('a template keeps every field, and is found by its links', async () => {
  const { refs, picture, template } = await full();
  expect(template).toMatchObject({
    name: 'Change the filter', description: 'Use a G4 filter', estimatedMinutes: 30, workType: 'preventive', priority: 'low', location: { name: 'Boiler room' }, asset: { name: 'Boiler' }, procedure: { name: 'Filter change' },
    assignees: [{ name: 'Sam Staff' }], teams: [{ id: refs.team.id }], relevantTeams: [{ id: refs.relevant.id }], categories: [{ id: refs.category.id }], vendors: [{ name: 'Boilers Inc' }], pictures: [{ id: picture.id }], hidden: ['description'], required: ['location'], version: 1,
  });
  const filters: [string, string][] = [['relevantTeam', refs.relevant.id], ['location', refs.location.id], ['asset', refs.asset.id], ['category', refs.category.id], ['procedure', refs.procedure.id]];
  for (const [field, id] of filters) {
    expect([field, (await staff.get(`/templates?filter=${encodeURIComponent(JSON.stringify([{ field, op: 'in', values: [id] }]))}`)).body.total]).toEqual([field, 1]);
  }
  expect((await a.get(`/templates?filter=${encodeURIComponent(JSON.stringify([{ field: 'assetTypes', op: 'in', values: ['Heating'] }]))}`)).body.total).toBeGreaterThan(0);
  const changed = (await a.patch(`/templates/${template.id}`, { version: 1, name: 'Change it', relevantTeamIds: [], hidden: [] })).body;
  expect(changed).toMatchObject({ name: 'Change it', relevantTeams: [], hidden: [], teams: [{ id: refs.team.id }], version: 2 });
  const other = await makeOrg(t, 'Other');
  expect((await other.get(`/templates/${template.id}`)).status).toBe(404);
  await a.del(`/templates/${template.id}`);
  expect((await a.get(`/templates/${template.id}`)).status).toBe(404);
});

test('a required field cannot be hidden without a value', async () => {
  const body = { name: 'x', hidden: ['asset', 'assigned'], required: ['asset', 'assigned'] };
  expect((await a.post('/templates', body)).body.error).toMatchObject({ code: 'invalid', fields: { assetId: expect.any(String), assigneeIds: expect.any(String) } });
  const asset = await made('/assets', { name: 'Pump' });
  const ok = await made('/templates', { ...body, assetId: asset.id, assigneeIds: [staff.userId] });
  expect((await a.patch(`/templates/${ok.id}`, { version: 1, assetId: null })).status).toBe(422);
});

test('a work order takes what it was not told from the template, without what is gone', async () => {
  const { refs, template } = await full();
  const wo = await made('/workorders', { title: 'Filter, now', templateId: template.id, priority: 'high' });
  expect(wo).toMatchObject({
    title: 'Filter, now', priority: 'high', description: 'Use a G4 filter', estimatedMinutes: 30, workType: 'preventive', template: { id: template.id, name: 'Change the filter' }, procedure: { name: 'Filter change' },
    location: { name: 'Boiler room' }, asset: { name: 'Boiler' }, assignees: [{ name: 'Sam Staff' }], teams: [{ id: refs.team.id }], categories: [{ id: refs.category.id }], vendors: [{ name: 'Boilers Inc' }], pictures: [{ name: 'p.png' }],
  });
  for (const url of [`/assets/${refs.asset.id}`, `/teams/${refs.team.id}`, `/vendors/${refs.vendor.id}`, `/categories/${refs.category.id}`, `/procedures/${refs.procedure.id}`]) expect((await a.del(url)).status).toBe(200);
  const later = await made('/workorders', { title: 'Again', templateId: template.id });
  expect(later).toMatchObject({ location: { name: 'Boiler room' }, asset: null, teams: [], vendors: [], categories: [], procedure: null, assignees: [{ name: 'Sam Staff' }] });
  const filter = encodeURIComponent(JSON.stringify([{ field: 'template', op: 'in', values: [template.id] }]));
  expect((await a.get(`/workorders?filter=${filter}`)).body.total).toBe(2);
  await a.del(`/templates/${template.id}`);
  expect((await a.post('/workorders', { title: 'x', templateId: template.id })).status).toBe(422);
  expect((await a.get(`/workorders/${wo.id}`)).body.template.deleted).toBe(true);
});

test('what a template requires is checked when the work order is made', async () => {
  const template = await made('/templates', { name: 'Ask for more', required: ['description', 'priority', 'pictures'] });
  const res = await a.post('/workorders', { title: 'x', templateId: template.id, description: ' ' });
  expect(res.body.error.fields).toEqual({ description: 'Required', priority: 'Required', pictures: 'Required' });
  const picture = (await upload(t, a, 'p.png', await png())).body;
  await made('/workorders', { title: 'x', templateId: template.id, description: 'Leak', priority: 'low', pictures: [picture.id] });
});

test('approving a request from a template keeps what the requester wrote', async () => {
  const { refs, template } = await full();
  const request = await made('/requests', { title: 'Cold room', description: 'It is freezing', locationId: refs.location.id });
  const wo = await made('/workorders', { title: request.title, description: request.description, locationId: refs.location.id, requestId: request.id, templateId: template.id });
  expect(wo).toMatchObject({ title: 'Cold room', description: 'It is freezing', procedure: { name: 'Filter change' }, assignees: [{ name: 'Sam Staff' }], request: { number: request.number } });
});

test('only published procedures go into templates', async () => {
  const draft = await made('/procedures', { name: 'Draft', items: [] });
  expect((await a.post('/templates', { name: 'x', procedureId: draft.id })).body.error.fields).toHaveProperty('procedureId');
});
