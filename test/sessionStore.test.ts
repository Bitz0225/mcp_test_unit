import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSession, deleteSession, getSessionStatus, loadSession, saveSession } from '../src/sessionStore.ts';

const input = (targetPath = 'lib/cart/discount.dart') => ({
  title: 'Cart discounts',
  requirements: 'Apply the discount to eligible carts.',
  targetPath,
});

async function withProject(action: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-session-'));
  try {
    await action(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('creates an ordered readable session JSON and reads status by identifier', async () => {
  await withProject(async (root: string) => {
    const { identifier, session } = await createSession(root, {
      ...input(), languageHint: 'Dart', frameworkHint: 'Flutter',
    });
    assert.equal(identifier, 'cart_discount_test');
    assert.deepEqual(Object.keys(JSON.parse(await readFile(join(root, 'test_sessions', `${identifier}.json`), 'utf8'))), [
      'summary', 'state', 'snapshots',
    ]);
    assert.equal(session.state.phase, 'discover');
    assert.equal(session.summary.targetPath, 'lib/cart/discount.dart');
    assert.equal(session.summary.configurationStatus, 'needs-input');
    assert.deepEqual(session.snapshots, {});

    const status = await getSessionStatus(root, identifier);
    assert.deepEqual(status, { identifier, summary: session.summary });
  });
});

test('normalizes camel-case path segments to snake case identifiers', async () => {
  await withProject(async (root: string) => {
    const { identifier } = await createSession(root, input('lib/cart/specialOffer.dart'));
    assert.equal(identifier, 'cart_special_offer_test');
  });
});

test('refuses a duplicate target with the existing identifier and phase', async () => {
  await withProject(async (root: string) => {
    await createSession(root, input());
    await assert.rejects(createSession(root, input()), /already exists \(id: cart_discount_test, phase: discover\).*continue it with that id, or delete it/);
  });
});

test('refuses distinct targets whose names normalize to the same identifier', async () => {
  await withProject(async (root: string) => {
    const first = await createSession(root, input('lib/a_b/c.dart'));
    assert.equal(first.identifier, 'a_b_c_test');
    await assert.rejects(
      createSession(root, input('lib/a/b_c.dart')),
      /identifier collision.*already used by target "lib\/a_b\/c\.dart".*Choose a target path/,
    );
  });
});

test('rejects unsafe target paths and identifiers', async () => {
  await withProject(async (root: string) => {
    await assert.rejects(createSession(root, input('../outside.dart')), /normalized path inside the project root/);
    await assert.rejects(createSession(root, input('D:\\outside.dart')), /must be relative/);
    await assert.rejects(getSessionStatus(root, '..\\outside'), /Invalid session identifier/);
  });
});

test('regenerates the summary from state and reports damaged files', async () => {
  await withProject(async (root: string) => {
    const { identifier } = await createSession(root, input());
    const file = join(root, 'test_sessions', `${identifier}.json`);
    const session = JSON.parse(await readFile(file, 'utf8'));
    session.summary.phase = 'done';
    await writeFile(file, JSON.stringify(session));
    assert.equal((await getSessionStatus(root, identifier)).summary.phase, 'discover');

    await writeFile(file, '{broken');
    await assert.rejects(getSessionStatus(root, identifier), /is damaged or has an unsupported format/);
  });
});

test('refuses unknown or mistyped state fields on load and on save', async () => {
  await withProject(async (root: string) => {
    const { identifier } = await createSession(root, input());
    const file = join(root, 'test_sessions', `${identifier}.json`);
    const original = await readFile(file, 'utf8');

    const session = await loadSession(root, identifier);
    // Deliberately invalid: a modify behavior without source or reason must be refused on save.
    session.state.behaviors = [{ id: 'b1', kind: 'modify', filePath: 'test/a_test.dart', test: { name: 'a' }, status: 'pending' }] as unknown as typeof session.state.behaviors;
    await assert.rejects(saveSession(root, identifier, session), /refusing to save an invalid session state/);
    assert.equal(await readFile(file, 'utf8'), original);

    const edited = JSON.parse(original);
    edited.state.unexpected = true;
    await writeFile(file, JSON.stringify(edited));
    await assert.rejects(loadSession(root, identifier), /is damaged or has an unsupported format/);
  });
});

test('refuses a test_sessions symlink that resolves outside the project root', async () => {
  await withProject(async (root: string) => {
    const outside = await mkdtemp(join(tmpdir(), 'mcp-session-outside-'));
    try {
      await mkdir(join(outside, 'test_sessions'));
      await symlink(join(outside, 'test_sessions'), join(root, 'test_sessions'), 'junction');
      await assert.rejects(createSession(root, input()), /resolves outside the project root/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test('deleteSession removes only the named session file and leaves other sessions and project files', async () => {
  await withProject(async (root: string) => {
    const first = await createSession(root, input('lib/a/one.dart'));
    const second = await createSession(root, input('lib/b/two.dart'));
    await mkdir(join(root, 'lib'), { recursive: true });
    await writeFile(join(root, 'lib', 'keep.dart'), 'keep');
    await deleteSession(root, first.identifier);
    await assert.rejects(getSessionStatus(root, first.identifier), { code: 'ENOENT' });
    assert.equal((await getSessionStatus(root, second.identifier)).identifier, second.identifier);
    assert.equal(await readFile(join(root, 'lib', 'keep.dart'), 'utf8'), 'keep');
  });
});

test('deleteSession rejects invalid identifiers and missing sessions', async () => {
  await withProject(async (root: string) => {
    await createSession(root, input());
    await assert.rejects(deleteSession(root, '../x'), /Invalid session identifier/);
    await assert.rejects(deleteSession(root, 'missing_test'), { code: 'ENOENT' });
  });
});

test('a target must be exactly one source file path', async () => {
  await withProject(async (root: string) => {
    for (const bad of ['lib/cart', 'lib/*.dart', 'lib/cart/', 'lib/a.dart|lib/b.dart']) {
      await assert.rejects(createSession(root, input(bad)), /Target|normalized/, bad);
    }
  });
});
