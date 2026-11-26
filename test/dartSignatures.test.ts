import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { extractSignatures, mask } from '../src/dartSignatures.ts';

const names = (source: string) => extractSignatures(source).signatures.map((item) => item.name);
const only = (source: string) => extractSignatures(source).signatures[0];

test('golden: the Flutter fixture file lib/pass.dart', async () => {
  const source = await readFile(new URL('./data/pass.dart', import.meta.url), 'utf8');
  assert.deepEqual(extractSignatures(source), { signatures: [{ name: 'value', kind: 'function', parameters: [] }], unread: [], enums: [] });
});

test('positional, optional positional, named and required parameters', () => {
  const f = only('double price(int qty, [String? coupon, bool vip = false], {required num tax, int rounding = 2, List<int>? ids}) => 1;');
  assert.deepEqual(f.parameters.map((p) => [p.name, p.type, p.nullable, p.named, p.required, p.hasDefault]), [
    ['qty', 'int', false, false, true, false],
    ['coupon', 'String', true, false, false, false],
    ['vip', 'bool', false, false, false, true],
    ['tax', 'num', false, true, true, false],
    ['rounding', 'int', false, true, false, true],
    ['ids', 'List<int>', true, true, false, false],
  ]);
});

test('nested generics, trailing commas, multi-line signatures, annotations and defaults with commas', () => {
  const f = only(`
    void run(
      Map<String, List<int>> table,
      @Deprecated('x, y') covariant Set<String> keys,
      {List<int> defaults = const [1, 2, 3],
       String label = 'a, b',}
    ) {}
  `);
  assert.deepEqual(f.parameters.map((p) => [p.name, p.type, p.hasDefault]), [
    ['table', 'Map<String, List<int>>', false], ['keys', 'Set<String>', false],
    ['defaults', 'List<int>', true], ['label', 'String', true],
  ]);
});

test('comments and strings with braces or parentheses do not confuse the scan', () => {
  const source = `
    // void fake(int a) {}
    /* nested /* void fake2(int b) */ still comment */
    String text = "void fake3(int c) { }";
    int real(int a) { var s = '}'; return a; }
    int after(int b) => b;
  `;
  assert.deepEqual(names(source), ['after', 'real']);
  assert.equal(mask("a // c\n'x(' b").includes('x('), false);
});

test('classes: methods, constructors, named and factory constructors, fields, generics', () => {
  const result = extractSignatures(`
    class Cart<T> extends Base with Mixin implements Thing {
      final int limit;
      final String? owner;
      Cart(this.limit, {this.owner});
      Cart.named(super.id, int size) : assert(size > 0);
      factory Cart.fromJson(Map<String, dynamic> json) => Cart(1);
      T add<R>(T item, {int times = 1}) { return item; }
      static Cart empty() => Cart(0);
      void _hidden(int a) {}
      int get total => 1;
    }
    class _Private { void visible(int a) {} }
  `);
  assert.deepEqual(result.signatures.map((item) => [item.name, item.kind]), [
    ['Cart', 'constructor'], ['Cart.add', 'method'], ['Cart.empty', 'method'], ['Cart.fromJson', 'constructor'], ['Cart.named', 'constructor'],
  ]);
  const unnamed = result.signatures.find((item) => item.name === 'Cart')!;
  assert.deepEqual(unnamed.parameters.map((p) => [p.name, p.type, p.nullable, p.named]), [['limit', 'int', false, false], ['owner', 'String', true, true]]);
  const named = result.signatures.find((item) => item.name === 'Cart.named')!;
  assert.deepEqual(named.parameters.map((p) => [p.name, p.type]), [['id', null], ['size', 'int']]);
});

test('this.x finds a field declared after the constructor; untyped parameters are dynamic', () => {
  const result = extractSignatures('class A { A(this.x, y); final double x; }');
  assert.deepEqual(result.signatures[0].parameters.map((p) => [p.name, p.type, p.nullable]), [['x', 'double', false], ['y', 'dynamic', true]]);
});

test('same-file enums are recorded, and their bodies are not read as functions', () => {
  const result = extractSignatures('enum Mode { fast, slow; const Mode(); } void use(Mode m) {}');
  assert.deepEqual(result.enums, ['Mode']);
  assert.deepEqual(result.signatures.map((item) => item.name), ['use']);
});

test('always unread: function-typed, record-typed and typedef-typed parameters, operators, setters, extensions', () => {
  const result = extractSignatures(`
    typedef Callback = void Function(int);
    typedef int Legacy(int x);
    void a(void Function(int) cb) {}
    void b(int cb(int x)) {}
    void c((int, int) pair) {}
    void d(Callback cb) {}
    void e(Legacy cb) {}
    class K { bool operator ==(Object other) => true; set v(int x) {} }
    extension Ext on String { int twice(int a) => a; }
  `);
  assert.deepEqual(result.signatures, []);
  assert.deepEqual(result.unread, [
    { symbol: 'K.operator', reason: 'operators are not read' },
    { symbol: 'K.v', reason: 'setters are not read' },
    { symbol: 'a', reason: 'function-typed parameter' },
    { symbol: 'b', reason: 'function-typed parameter' },
    { symbol: 'c', reason: 'record-typed parameter' },
    { symbol: 'd', reason: 'typedef-typed parameter' },
    { symbol: 'e', reason: 'typedef-typed parameter' },
    { symbol: 'extension Ext', reason: 'extension methods are not read' },
  ]);
});

test('a part file is not read', () => {
  assert.deepEqual(extractSignatures("part of 'a.dart';\nvoid f(int a) {}").unread, [{ symbol: '*', reason: 'part file: its declarations are not read' }]);
});

test('malformed input returns unread entries instead of throwing; BOM and CRLF are normalized', () => {
  assert.equal(extractSignatures('void broken(int a, {').unread[0].reason, 'unclosed parameter list');
  assert.doesNotThrow(() => extractSignatures('}}}} (((( {{ "unterminated'));
  assert.deepEqual(extractSignatures('﻿int f(int a)\r\n{\r\n return a;\r\n}\r\n'), extractSignatures('int f(int a)\n{\n return a;\n}\n'));
});

test('output is identical on repeated runs and symbols are sorted', () => {
  const source = 'int z(int a) => a; int b(int a) => a; class C { void m(int x) {} }';
  assert.deepEqual(extractSignatures(source), extractSignatures(source));
  assert.deepEqual(names(source), ['C.m', 'b', 'z']);
});
