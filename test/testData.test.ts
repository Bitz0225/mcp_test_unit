import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSession, type SessionRecord } from '../src/sessionStore.ts';
import { sourceHash } from '../src/cycle/shared.ts';
import { suggestTestData } from '../src/testData.ts';

const source = `import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

enum Tier { bronze, gold }

double price(int qty, String? coupon, {required Tier tier, Duration wait = Duration.zero, List<int> ids = const []}) => 1;
class Cart { Cart(Foo foo); void add(int qty) {} void remove(int qty) {} }
class Order { void add(int qty) {} }
void run(void Function() cb) {}
`;

async function withSession(action: (root: string, session: SessionRecord) => Promise<void>, text = source) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-testdata-'));
  try {
    await mkdir(join(root, 'lib'), { recursive: true });
    await writeFile(join(root, 'lib', 'checkout.dart'), text);
    await writeFile(join(root, 'pubspec.yaml'), 'name: app\ndev_dependencies:\n  mocktail: ^1.0.0\n');
    const { session } = await createSession(root, { title: 'Checkout', requirements: 'Prices.', targetPath: 'lib/checkout.dart' });
    session.snapshots['test/checkout_test.dart'] = "import 'package:mocktail/mocktail.dart';\nclass MockApi extends Mock {}\n";
    session.state.relatedTestFiles = ['test/checkout_test.dart'];
    await action(root, session);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('joins boundary values, enums, imports, conventions and unread symbols for one session', async () => {
  await withSession(async (root, session) => {
    const result = await suggestTestData(root, session);
    const byName = Object.fromEntries(result.parameters.map((item) => [item.symbol, item.parameters]));
    const [qty, coupon, tier, wait, ids] = byName.price!;
    assert.deepEqual(qty!.ideas.map((idea) => idea.label), ['zero', 'one', 'minus-one', 'int32-max', 'int32-min', '2^53']);
    assert.equal(qty!.kind, 'known');
    assert.equal(coupon!.ideas.at(-1)!.label, 'null');
    assert.equal(coupon!.ideas.length, 9);
    assert.deepEqual([tier!.kind, tier!.note, tier!.ideas], ['enum', 'cover every enum value', []]);
    assert.deepEqual(wait!.ideas.map((idea) => idea.label), ['zero', 'one-microsecond', 'negative', 'very-large']);
    assert.deepEqual(ids!.ideas.map((idea) => idea.label), ['empty', 'one-element', 'many-elements', 'duplicates']);
    assert.equal(byName.Cart![0]!.kind, 'unresolved-type');
    assert.deepEqual(result.dependencies.imports, ['dart:io', 'package:http']);
    assert.deepEqual(result.mockingConventions.declaredPackages, ['mocktail']);
    assert.deepEqual(result.mockingConventions.files[0]!.mockClasses, ['MockApi']);
    assert.deepEqual(result.unreadSymbols, [{ symbol: 'run', reason: 'function-typed parameter' }]);
  });
});

test('the same input gives byte-identical output', async () => {
  await withSession(async (root, session) => {
    assert.equal(JSON.stringify(await suggestTestData(root, session)), JSON.stringify(await suggestTestData(root, session)));
  });
});

test('symbol narrows the answer; an ambiguous or unknown name is an error that names candidates', async () => {
  await withSession(async (root, session) => {
    assert.deepEqual((await suggestTestData(root, session, 'price')).parameters.map((item) => item.symbol), ['price']);
    assert.deepEqual((await suggestTestData(root, session, 'Cart.remove')).parameters.map((item) => item.symbol), ['Cart.remove']);
    await assert.rejects(suggestTestData(root, session, 'add'), /ambiguous.*Cart\.add, Order\.add/);
    await assert.rejects(suggestTestData(root, session, 'nope'), /No symbol "nope".*price/);
    assert.deepEqual((await suggestTestData(root, session, 'run')).unreadSymbols.map((item) => item.symbol), ['run']);
  });
});

test('a non-.dart target and an oversized file are refused', async () => {
  await withSession(async (root, session) => {
    session.state.target.path = 'lib/checkout.txt';
    await assert.rejects(suggestTestData(root, session), /not a \.dart file/);
  });
  await withSession(async (root, session) => {
    await assert.rejects(suggestTestData(root, session), /larger than 1048576 bytes/);
  }, 'void a() {}\n' + '// x\n'.repeat(250000));
});

test('a symlink that leaves the project root is refused, and sourceHash shares the same check', async () => {
  await withSession(async (root, session) => {
    const outside = await mkdtemp(join(tmpdir(), 'mcp-outside-'));
    try {
      await writeFile(join(outside, 'secret.dart'), 'void secret(int a) {}\n');
      await rm(join(root, 'lib', 'checkout.dart'));
      try { await symlink(join(outside, 'secret.dart'), join(root, 'lib', 'checkout.dart')); } catch { return; } // no symlink right on this machine
      await assert.rejects(suggestTestData(root, session), /outside the project root/);
      await assert.rejects(sourceHash(root, 'lib/checkout.dart'), /outside the project root/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
