import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { selectStandards, tagVocabulary } from '../src/standardsCatalog.ts';

test('shipped catalog has the approved categories, tags, entries, and count floors', async () => {
  const catalog = JSON.parse(await readFile(new URL('../standards-catalog.json', import.meta.url), 'utf8'));
  assert.equal(catalog.categories.length, 8);
  assert.equal(catalog.tags.length, 21);
  assert.equal(catalog.entries.length, 51);
  assert.deepEqual([1, 2, 3].map((count) => catalog.entries.filter((entry: { minCount: number }) => entry.minCount === count).length), [35, 11, 5]);
  assert.equal(new Set(catalog.entries.map((entry: { id: string }) => entry.id)).size, 51);
  assert.deepEqual(catalog.matching.visibleToAI, ['id', 'category', 'description', 'minCount']);
});

test('any-of tags, all-of alsoRequires, universal entries, and full match are deterministic', () => {
  const none = selectStandards([]);
  assert.deepEqual(none.standards.map((entry) => entry.id), ['happy-typical', 'happy-requirement-traceability']);
  const throws = selectStandards(['throws']);
  assert.ok(throws.standards.some((entry) => entry.id === 'error-documented-errors'));
  assert.ok(!throws.standards.some((entry) => entry.id === 'error-state-unchanged'));
  const both = selectStandards(['stateful', 'throws', 'throws']);
  assert.deepEqual(both.tags, ['throws', 'stateful']);
  assert.ok(both.standards.some((entry) => entry.id === 'error-state-unchanged'));
  assert.deepEqual(both, selectStandards(['throws', 'stateful']));
  assert.ok(selectStandards(['object']).standards.some((entry) => entry.id === 'happy-result-structure'));
  assert.ok(selectStandards(['collection']).standards.some((entry) => entry.id === 'happy-result-structure'));
  assert.equal(selectStandards(tagVocabulary().map((tag) => tag.id)).standards.length, 51);
});

test('unknown tags report the valid vocabulary and returned data cannot mutate the catalog', () => {
  assert.throws(() => selectStandards(['nope']), /Unknown applicability tag\(s\): nope\. Valid tags: number, floating-point/);
  const selected = selectStandards(['number']);
  assert.equal(selected.standards.some((entry) => 'ideas' in entry || 'appliesTo' in entry), false);
  selected.standards[0].description = 'altered';
  const vocabulary = tagVocabulary();
  vocabulary[0].meaning = 'altered';
  assert.notEqual(selectStandards(['number']).standards[0].description, 'altered');
  assert.notEqual(tagVocabulary()[0].meaning, 'altered');
});
