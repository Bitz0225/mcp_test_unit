import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

type Idea = { label: string; value: string };
const data = JSON.parse(await readFile(new URL('../test-data-boundaries.json', import.meta.url), 'utf8')) as {
  types: Record<string, Idea[] | { sameAs: string[] }>;
  nullable: Idea;
  ioImports: string[];
};
const labels = (type: string) => (data.types[type] as Idea[]).map((idea) => idea.label);

test('every type has exactly the approved labels, in order', () => {
  assert.deepEqual(labels('int'), ['zero', 'one', 'minus-one', 'int32-max', 'int32-min', '2^53']);
  assert.deepEqual(labels('double'), ['zero', 'negative-zero', 'tenth', 'tiny', 'huge', 'nan', 'infinity', 'negative-infinity']);
  assert.deepEqual(labels('String'), ['empty', 'single-space', 'whitespace-only', 'one-character', 'long-1000', 'accented', 'emoji', 'embedded-newline']);
  assert.deepEqual(labels('bool'), ['true', 'false']);
  assert.deepEqual(labels('List<T>'), ['empty', 'one-element', 'many-elements', 'duplicates']);
  assert.deepEqual(labels('Set<T>'), ['empty', 'one-element', 'many-elements']);
  assert.deepEqual(labels('Map<K,V>'), ['empty', 'one-entry', 'many-entries']);
  assert.deepEqual(labels('DateTime'), ['epoch', 'leap-day', 'month-end', 'dst-change']);
  assert.deepEqual(labels('Duration'), ['zero', 'one-microsecond', 'negative', 'very-large']);
});

test('num reuses the int and double sets, nullable adds null, the I/O list is sorted and fixed', () => {
  assert.deepEqual(data.types.num, { sameAs: ['int', 'double'] });
  assert.deepEqual(data.nullable, { label: 'null', value: 'null' });
  assert.deepEqual(data.ioImports, ['dart:html', 'dart:io', 'package:dio', 'package:http', 'package:path_provider', 'package:shared_preferences', 'package:sqflite']);
  assert.deepEqual([...data.ioImports].sort(), data.ioImports);
});

test('every idea has a nonblank label and value, and labels are unique per type', () => {
  for (const [type, ideas] of Object.entries(data.types)) {
    if (!Array.isArray(ideas)) continue;
    assert.equal(new Set(ideas.map((idea) => idea.label)).size, ideas.length, type);
    for (const idea of ideas) assert.ok(idea.label.trim() && idea.value.trim(), `${type}/${idea.label}`);
  }
});
