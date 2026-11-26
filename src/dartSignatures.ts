/**
 * Reads parameter signatures from one Dart source file for `suggest_test_data` (TEST_DATA_HELPER.md step 2).
 * Comments and string contents are masked first, then a small scanner walks declarations. It prefers failing to
 * guessing: anything it cannot read lands in `unread` with a reason and never throws.
 *
 * shortcut: no full Dart grammar. String interpolation containing quotes, and map literals inside an
 * initializer list, can confuse the scanner; upgrade to a real parser if these show up in practice.
 */

export type Parameter = {
  name: string;
  /** Declared type without a trailing `?`; `null` when it cannot be resolved (`super.x`, unknown `this.x`). */
  type: string | null;
  nullable: boolean;
  named: boolean;
  required: boolean;
  hasDefault: boolean;
};
export type Signature = { name: string; kind: 'function' | 'method' | 'constructor'; parameters: Parameter[] };
export type Unread = { symbol: string; reason: string };
export type Extraction = { signatures: Signature[]; unread: Unread[]; enums: string[] };

const MODIFIERS = new Set(['external', 'static', 'factory', 'const', 'abstract', 'final', 'late', 'covariant', 'base', 'sealed', 'interface', 'required', 'var']);
const IDENT = /[A-Za-z_$][\w$]*/;

/** Replaces comment text and string contents with spaces, keeping length and newlines, so offsets still line up. */
export function mask(source: string): string {
  const out = source.split('');
  const blank = (from: number, to: number) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? source.length : end;
      blank(i, stop); i = stop;
    } else if (c === '/' && source[i + 1] === '*') {
      let depth = 1; let j = i + 2;
      while (j < source.length && depth > 0) {
        if (source.startsWith('/*', j)) { depth++; j += 2; } else if (source.startsWith('*/', j)) { depth--; j += 2; } else j++;
      }
      blank(i, j); i = j;
    } else if (c === "'" || c === '"') {
      const raw = i > 0 && source[i - 1] === 'r';
      const quote = source.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      let j = i + quote.length;
      while (j < source.length && !source.startsWith(quote, j)) {
        if (!raw && source[j] === '\\') j += 2;
        else if (!raw && source.startsWith('${', j)) { j = closeBrace(source, j + 1); }
        else if (quote.length === 1 && source[j] === '\n') break; // unterminated: stop at the line end
        else j++;
      }
      const end = Math.min(j + (source.startsWith(quote, j) ? quote.length : 0), source.length);
      blank(i + quote.length, Math.max(i + quote.length, end - quote.length)); i = end;
    } else i++;
  }
  return out.join('');
}

function closeBrace(s: string, open: number): number {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    if (s[k] === '{') depth++;
    else if (s[k] === '}' && --depth === 0) return k + 1;
  }
  return s.length;
}

const OPEN = '([{';
const CLOSE = ')]}';
/** Index just after the bracket that closes the one at `open`, or -1 when it never closes. */
function matching(s: string, open: number): number {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    if (OPEN.includes(s[k])) depth++;
    else if (CLOSE.includes(s[k]) && --depth === 0) return k + 1;
  }
  return -1;
}

/** Moves past the end of a statement: the next `;` at depth 0. Stops before a `}` that closes the enclosing body. */
function skipStatement(s: string, from: number): number {
  let depth = 0;
  for (let k = from; k < s.length; k++) {
    if (OPEN.includes(s[k])) depth++;
    else if (CLOSE.includes(s[k])) { if (depth === 0) return k; depth--; }
    else if (s[k] === ';' && depth === 0) return k + 1;
  }
  return s.length;
}

function skipSpace(s: string, from: number): number {
  let k = from;
  while (k < s.length && /\s/.test(s[k])) k++;
  return k;
}

function skipAnnotation(s: string, from: number): number {
  let k = from + 1;
  while (k < s.length && /[\w$.]/.test(s[k])) k++;
  const next = skipSpace(s, k);
  if (s[next] === '(') { const end = matching(s, next); return end < 0 ? s.length : end; }
  return k;
}

type Header = { text: string; stop: '(' | '{' | ';' | '=' | '=>' | '}' | ''; at: number; operator: boolean };

/** Reads text up to the first `(`, `{`, `;`, `=` or `=>` outside angle brackets. */
function readHeader(s: string, from: number): Header {
  let angle = 0; let k = from; let operator = false;
  for (; k < s.length; k++) {
    const c = s[k];
    if (c === '<') angle++;
    else if (c === '>' && angle > 0) angle--;
    if (angle > 0) continue;
    if (c === '=' && s[k + 1] === '>') return { text: s.slice(from, k), stop: '=>', at: k, operator };
    if (/\boperator\s*$/.test(s.slice(from, k)) && /[=<>!+\-*/%&|^~[\]]/.test(c)) {
      operator = true;
      while (k < s.length && /[=<>!+\-*/%&|^~[\]]/.test(s[k])) k++;
      k--; continue;
    }
    if (c === '(' || c === '{' || c === ';' || c === '=' || c === '}') return { text: s.slice(from, k), stop: c, at: k, operator };
  }
  return { text: s.slice(from), stop: '', at: s.length, operator };
}

/** Splits at whitespace that is outside angle brackets and parentheses. */
function tokens(text: string): string[] {
  const out: string[] = []; let cur = ''; let angle = 0; let paren = 0;
  for (const c of text) {
    if (c === '<') angle++; else if (c === '>' && angle > 0) angle--;
    else if (c === '(') paren++; else if (c === ')') paren--;
    if (/\s/.test(c) && angle === 0 && paren === 0) { if (cur) out.push(cur); cur = ''; } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

function stripTrailingGenerics(text: string): string {
  const t = text.trimEnd();
  if (!t.endsWith('>')) return t;
  let depth = 0;
  for (let k = t.length - 1; k >= 0; k--) {
    if (t[k] === '>') depth++;
    else if (t[k] === '<' && --depth === 0) return t.slice(0, k).trimEnd();
  }
  return t;
}

type Raw = { text: string; named: boolean; optional: boolean };

/** Splits a parameter list at top-level commas, noting the `[...]` and `{...}` groups. */
function splitParameters(list: string): Raw[] {
  const out: Raw[] = []; let cur = ''; let depth = 0; let angle = 0; let mode: 'positional' | 'optional' | 'named' = 'positional';
  const push = () => { if (cur.trim()) out.push({ text: cur.trim(), named: mode === 'named', optional: mode === 'optional' }); cur = ''; };
  for (const c of list) {
    if (depth === 0 && angle === 0) {
      if ((c === '{' || c === '[') && !cur.trim() && mode === 'positional') { mode = c === '{' ? 'named' : 'optional'; continue; }
      if ((c === '}' || c === ']') && mode !== 'positional') { push(); mode = 'positional'; continue; }
      if (c === ',') { push(); continue; }
    }
    if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
    else if (c === '<') angle++; else if (c === '>' && angle > 0) angle--;
    cur += c;
  }
  push();
  return out;
}

type Parsed = { parameter: Parameter } | { unread: string };

function parseParameter(raw: Raw, fields: Map<string, string>, typedefs: Set<string>): Parsed {
  let text = raw.text;
  while (text.startsWith('@')) text = text.slice(skipAnnotation(text, 0)).trim();
  let hasDefault = false;
  let depth = 0; let angle = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
    else if (c === '<') angle++; else if (c === '>' && angle > 0 && text[k - 1] !== '=') angle--;
    else if ((c === '=' || c === ':') && depth === 0 && angle === 0) { hasDefault = true; text = text.slice(0, k).trim(); break; }
  }
  if (text.startsWith('(')) return { unread: 'record-typed parameter' };
  if (/\bFunction\s*[<(]/.test(text) || /[\w$>?]\s*\(/.test(text)) return { unread: 'function-typed parameter' };
  const parts = tokens(text);
  const required = parts.includes('required');
  const words = parts.filter((part) => !MODIFIERS.has(part));
  const last = words.pop();
  if (!last || !IDENT.test(last)) return { unread: 'unreadable parameter' };
  const fieldFormal = /^(this|super)\./.exec(last);
  const name = fieldFormal ? last.slice(fieldFormal[0].length) : last;
  let type: string | null = words.join(' ') || (fieldFormal ? null : 'dynamic');
  if (fieldFormal?.[1] === 'this') type = words.join(' ') || fields.get(name) || null;
  if (type && typedefs.has(type.replace(/\?$/, ''))) return { unread: 'typedef-typed parameter' };
  const nullable = type === null ? false : type.endsWith('?') || type === 'dynamic';
  return {
    parameter: {
      name, type: type === null ? null : type.replace(/\?$/, ''), nullable,
      named: raw.named, required: raw.named ? required : !raw.optional, hasDefault,
    },
  };
}

type Context = { kind: 'top' } | { kind: 'class'; name: string; fields: Map<string, string> };

type Collected = Extraction & { typedefs: Set<string> };

function scanBody(s: string, start: number, ctx: Context, out: Collected): number {
  let i = start;
  while (i < s.length) {
    i = skipSpace(s, i);
    if (i >= s.length) break;
    if (s[i] === '}') { i++; if (ctx.kind === 'class') return i; continue; }
    if (s[i] === ';') { i++; continue; }
    while (s[i] === '@') i = skipSpace(s, skipAnnotation(s, i));
    const header = readHeader(s, i);
    const text = header.text.replace(/\s+/g, ' ').trim();
    if (header.stop === '}' || header.stop === '') { i = header.at; if (s[i] === '}') return i + 1; break; }

    if (header.stop === '(') {
      const close = matching(s, header.at);
      if (close < 0) { out.unread.push({ symbol: nameOf(text) ?? '*', reason: 'unclosed parameter list' }); return s.length; }
      let k = close; let depth = 0;
      for (; k < s.length; k++) {
        if ('([['.includes(s[k])) depth++; else if (')]'.includes(s[k])) depth--;
        else if (depth <= 0 && s[k] === '{') { k = closeBrace(s, k); break; }
        else if (depth <= 0 && s[k] === ';') { k++; break; }
        else if (depth <= 0 && s[k] === '=' && s[k + 1] === '>') { k = skipStatement(s, k); break; }
      }
      record(text, s.slice(header.at + 1, close - 1), header.operator, ctx, out);
      i = k;
    } else if (header.stop === '{') {
      i = enterBlock(s, text, header.at, out);
    } else {
      if (/^typedef\b/.test(text)) { const name = nameOf(text); if (name) out.typedefs.add(name); }
      else if (ctx.kind === 'class' && header.stop !== '=>') addField(text, ctx.fields);
      i = skipStatement(s, header.at);
    }
  }
  return i;
}

function nameOf(text: string): string | null {
  const m = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*$/.exec(stripTrailingGenerics(text));
  return m ? m[1] : null;
}

function addField(text: string, fields: Map<string, string>): void {
  const words = tokens(text).filter((word) => !MODIFIERS.has(word));
  if (words.length >= 2) fields.set(words[words.length - 1], words.slice(0, -1).join(' '));
}

/** A `{` that is not a function body: a class-like declaration, or a block to skip. Returns the index after it. */
function enterBlock(s: string, text: string, open: number, out: Collected): number {
  const after = closeBrace(s, open);
  const kind = /\b(class|mixin|enum|extension)\b/.exec(text);
  if (!kind) return after;
  if (kind[1] === 'extension') { out.unread.push({ symbol: `extension ${text.replace(/^.*\bextension\b\s*(type\s+)?/, '').split(/\s+on\s+/)[0] || '(unnamed)'}`.trim(), reason: 'extension methods are not read' }); return after; }
  const name = new RegExp(`\\b${kind[1]}\\s+(${IDENT.source})`).exec(text)?.[1];
  if (!name) return after;
  if (kind[1] === 'enum') { if (!name.startsWith('_')) out.enums.push(name); return after; }
  if (name.startsWith('_')) return after;
  const ctx: Context = { kind: 'class', name, fields: new Map() };
  // Fields can be declared after the constructor that uses them, so read the body twice: fields first.
  const before = { s: out.signatures.length, u: out.unread.length };
  scanBody(s, open + 1, ctx, out);
  out.signatures.splice(before.s); out.unread.splice(before.u);
  scanBody(s, open + 1, ctx, out);
  return after;
}

function record(text: string, list: string, operator: boolean, ctx: Context, out: Collected): void {
  const clean = stripTrailingGenerics(text);
  const words = tokens(clean);
  const name = nameOf(clean);
  if (/^typedef\b/.test(text)) return; // an old-style function typedef is not a callable symbol
  if (operator) { out.unread.push({ symbol: `${ctx.kind === 'class' ? ctx.name + '.' : ''}operator`, reason: 'operators are not read' }); return; }
  if (!name || /^(if|for|while|switch|catch|return)$/.test(name)) return;
  const qualified = ctx.kind === 'class' ? (name.startsWith(`${ctx.name}.`) || name === ctx.name ? name : `${ctx.name}.${name}`) : name;
  if (name.split('.').some((part) => part.startsWith('_'))) return;
  if (words.length >= 2 && words[words.length - 2] === 'set') { out.unread.push({ symbol: qualified, reason: 'setters are not read' }); return; }
  const isConstructor = ctx.kind === 'class' && (name === ctx.name || name.startsWith(`${ctx.name}.`));
  const parameters: Parameter[] = [];
  const fields = ctx.kind === 'class' ? ctx.fields : new Map<string, string>();
  for (const raw of splitParameters(list)) {
    const parsed = parseParameter(raw, fields, out.typedefs);
    if ('unread' in parsed) { out.unread.push({ symbol: qualified, reason: parsed.unread }); return; }
    parameters.push(parsed.parameter);
  }
  out.signatures.push({ name: qualified, kind: isConstructor ? 'constructor' : ctx.kind === 'class' ? 'method' : 'function', parameters });
}

/** Extracts signatures from Dart source. Never throws; deterministic for the same text. */
export function extractSignatures(source: string): Extraction {
  const text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const out: Collected = { signatures: [], unread: [], enums: [], typedefs: new Set() };
  try {
    const masked = mask(text);
    if (/^\s*part\s+of\b/m.test(masked)) return { signatures: [], unread: [{ symbol: '*', reason: 'part file: its declarations are not read' }], enums: [] };
    // Typedef names are needed before the first use, so collect them in a first pass.
    for (const m of masked.matchAll(/^\s*typedef\s+(?:[^=;(]*?\s)?([A-Za-z_$][\w$]*)\s*(?:<[^=;(]*>)?\s*[=(]/gm)) out.typedefs.add(m[1]);
    scanBody(masked, 0, { kind: 'top' }, out);
  } catch {
    return { signatures: [], unread: [{ symbol: '*', reason: 'could not read this file' }], enums: [] };
  }
  const bySymbol = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return {
    signatures: out.signatures.sort(bySymbol),
    unread: [...new Map(out.unread.map((item) => [`${item.symbol}\0${item.reason}`, item])).values()]
      .sort((a, b) => (a.symbol + a.reason < b.symbol + b.reason ? -1 : 1)),
    enums: [...new Set(out.enums)].sort(),
  };
}
