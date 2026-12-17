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
