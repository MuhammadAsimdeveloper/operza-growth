import test from 'node:test';
import assert from 'node:assert/strict';
import { createFormsRepository } from '../lib/forms-repository.mjs';

test('Forms repository persists and maps quiz kind on create and update', async () => {
  const calls = [];
  const row = {
    id: 'form-quiz-1',
    agency_id: 'agency-1',
    location_id: 'location-1',
    name: 'AI Fundamentals Quiz',
    kind: 'quiz',
    description: 'Quiz description',
    public_slug: 'ai-fundamentals',
    status: 'draft',
    published: false,
    fields: [],
    completion: { showScore: true, passingScore: 4 },
    submissions_count: 0,
    created_at: new Date('2026-12-17T00:00:00Z'),
    updated_at: new Date('2026-12-17T00:00:00Z')
  };
  const tx = {
    agencyId: 'agency-1',
    locationId: 'location-1',
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('INSERT INTO forms')) return { rows: [row], rowCount: 1 };
      if (sql.includes('SELECT * FROM forms')) return { rows: [row], rowCount: 1 };
      if (sql.includes('UPDATE forms')) return { rows: [{ ...row, kind: values[4] }], rowCount: 1 };
      if (sql.includes('DELETE FROM forms_public_index')) return { rows: [], rowCount: 1 };
      if (sql.includes('INSERT INTO forms_public_index')) return { rows: [{ slug: values[0] }], rowCount: 1 };
      throw new Error('Unexpected query: ' + sql);
    }
  };
  const repo = createFormsRepository();

  const created = await repo.createForm(tx, {
    name: 'AI Fundamentals Quiz',
    kind: 'quiz',
    publicSlug: 'ai-fundamentals',
    completion: { showScore: true, passingScore: 4 }
  });
  assert.equal(created.kind, 'quiz');
  const insert = calls.find((call) => call.sql.includes('INSERT INTO forms'));
  assert.match(insert.sql, /name, kind, description/);
  assert.equal(insert.values[4], 'quiz');

  const updated = await repo.updateForm(tx, {
    id: 'form-quiz-1',
    patch: { kind: 'survey' }
  });
  assert.equal(updated.kind, 'survey');
});

test('published forms synchronise an explicit or UUID-fallback public slug transactionally', async () => {
  const calls = [];
  const publishedRow = {
    id: '33333333-3333-4333-8333-333333333333',
    agency_id: 'agency-1',
    location_id: 'location-1',
    name: 'Public quiz',
    kind: 'quiz',
    description: '',
    public_slug: 'ai-fundamentals',
    status: 'published',
    published: true,
    fields: [],
    completion: {},
    submissions_count: 0
  };
  const tx = {
    agencyId: 'agency-1',
    locationId: 'location-1',
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes('INSERT INTO forms')) return { rows: [publishedRow], rowCount: 1 };
      if (sql.includes('DELETE FROM forms_public_index')) return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO forms_public_index')) return { rows: [{ slug: values[0] }], rowCount: 1 };
      throw new Error('Unexpected query: ' + sql);
    }
  };

  const form = await createFormsRepository().createForm(tx, {
    name: 'Public quiz',
    kind: 'quiz',
    publicSlug: 'AI-Fundamentals',
    published: true
  });
  assert.equal(form.publicSlug, 'ai-fundamentals');
  const indexInsert = calls.find((call) => call.sql.includes('INSERT INTO forms_public_index'));
  assert.deepEqual(indexInsert.values, [
    'ai-fundamentals',
    'agency-1',
    'location-1',
    publishedRow.id
  ]);
});

test('published forms without a custom slug are indexed by their stable form UUID', async () => {
  const calls = [];
  const row = {
    id: '44444444-4444-4444-8444-444444444444',
    agency_id: 'agency-1',
    location_id: 'location-1',
    name: 'No custom slug',
    kind: 'form',
    public_slug: null,
    status: 'published',
    published: true,
    fields: [],
    completion: {},
    submissions_count: 0
  };
  const tx = {
    agencyId: 'agency-1',
    locationId: 'location-1',
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes('INSERT INTO forms')) return { rows: [row], rowCount: 1 };
      if (sql.includes('DELETE FROM forms_public_index')) return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO forms_public_index')) return { rows: [{ slug: values[0] }], rowCount: 1 };
      throw new Error('Unexpected query: ' + sql);
    }
  };
  await createFormsRepository().createForm(tx, { name: row.name, status: 'published' });
  assert.equal(calls.find((call) => call.sql.includes('INSERT INTO forms_public_index')).values[0], row.id);
});

test('public form slug collisions fail instead of transferring a slug across tenants', async () => {
  const row = {
    id: '55555555-5555-4555-8555-555555555555',
    agency_id: 'agency-1',
    location_id: 'location-1',
    name: 'Collision',
    kind: 'form',
    public_slug: 'taken',
    status: 'published',
    published: true,
    fields: [],
    completion: {},
    submissions_count: 0
  };
  const tx = {
    agencyId: 'agency-1',
    locationId: 'location-1',
    async query(sql) {
      if (sql.includes('INSERT INTO forms')) return { rows: [row], rowCount: 1 };
      if (sql.includes('DELETE FROM forms_public_index')) return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO forms_public_index')) return { rows: [], rowCount: 0 };
      throw new Error('Unexpected query: ' + sql);
    }
  };
  await assert.rejects(
    createFormsRepository().createForm(tx, { name: row.name, publicSlug: 'taken', published: true }),
    { code: 'PUBLIC_FORM_SLUG_TAKEN' }
  );
});

test('public form scope resolves only a slug-to-tenant mapping and normalises case', async () => {
  let queryValues;
  const pool = {
    async query(sql, values) {
      assert.match(sql, /FROM forms_public_index/);
      queryValues = values;
      return {
        rows: [{
          slug: 'ai-basics',
          agency_id: 'agency-2',
          location_id: 'location-2',
          form_id: '66666666-6666-4666-8666-666666666666'
        }]
      };
    }
  };
  const scope = await createFormsRepository().getPublicSlugScope(pool, 'AI-BASICS');
  assert.deepEqual(queryValues, ['ai-basics']);
  assert.deepEqual(scope, {
    slug: 'ai-basics',
    agencyId: 'agency-2',
    locationId: 'location-2',
    formId: '66666666-6666-4666-8666-666666666666'
  });
});
