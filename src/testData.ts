import { readFileSync } from 'node:fs';
import * as z from 'zod/v4';
import { extractSignatures, type Parameter } from './dartSignatures.js';
import { mockingConventions } from './mockingConventions.js';
import type { SessionRecord } from './sessionStore.js';
import { readTargetSource } from './targetSource.js';

/** Largest target source the tool reads. */
export const SOURCE_CAP_BYTES = 1024 * 1024;

const ideaSchema = z.object({ label: z.string(), value: z.string() });
const boundariesSchema = z.object({
  types: z.record(z.string(), z.union([z.array(ideaSchema), z.object({ sameAs: z.array(z.string()) })])),
  nullable: ideaSchema,
  ioImports: z.array(z.string()),
});
const boundaries = boundariesSchema.parse(JSON.parse(readFileSync(new URL('../test-data-boundaries.json', import.meta.url), 'utf8')));

export type Idea = z.infer<typeof ideaSchema>;

function ideasFor(key: string): Idea[] | undefined {
  const entry = boundaries.types[key];
  if (!entry) return undefined;
  return Array.isArray(entry) ? entry : entry.sameAs.flatMap((name) => ideasFor(name) ?? []);
}

/** Maps a declared type to its key in the boundary data (`List<int>` to `List<T>`), or undefined when none applies. */
function boundaryKey(type: string): string | undefined {
  if (/^List<.+>$/.test(type)) return 'List<T>';
  if (/^Set<.+>$/.test(type)) return 'Set<T>';
  if (/^Map<.+>$/.test(type)) return 'Map<K,V>';
  return boundaries.types[type] ? type : undefined;
}

type Described = Omit<Parameter, 'type'> & { type: string | null; kind: 'known' | 'enum' | 'unresolved-type'; note?: string; ideas: Idea[] };

function describe(parameter: Parameter, enums: Set<string>): Described {
  const { type, ...rest } = parameter;
  if (type !== null && enums.has(type)) return { ...rest, type, kind: 'enum', note: 'cover every enum value', ideas: [] };
  const key = type === null ? undefined : boundaryKey(type);
  if (type === null || key === undefined) return { ...rest, type, kind: 'unresolved-type', ideas: [] };
  return { ...rest, type, kind: 'known', ideas: [...(ideasFor(key) ?? []), ...(parameter.nullable ? [boundaries.nullable] : [])] };
}

function ioImports(source: string): string[] {
  const uris = [...source.matchAll(/^\s*(?:import|export)\s+['"]([^'"]+)['"]/gm)].map((match) => match[1]!);
  return [...new Set(boundaries.ioImports.filter((entry) => uris.some((uri) => uri === entry || uri.startsWith(`${entry}/`))))].sort();
}

/**
 * Builds the `suggest_test_data` answer for one session. Read-only and deterministic. Phase and mode gating
 * belong to the tool; this checks only what concerns the read (`.dart`, size cap, `symbol` lookup).
 */
export async function suggestTestData(root: string, session: SessionRecord, symbol?: string) {
  const path = session.state.target.path;
  if (!path.toLowerCase().endsWith('.dart')) throw new Error(`The target ${path} is not a .dart file, so its signatures are not read.`);
  const source = (await readTargetSource(root, path, SOURCE_CAP_BYTES)).toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const extraction = extractSignatures(source);
  const enums = new Set(extraction.enums);

  let signatures = extraction.signatures;
  let unread = extraction.unread;
  if (symbol) {
    signatures = signatures.filter((item) => item.name === symbol);
    if (!signatures.length) {
      const candidates = extraction.signatures.filter((item) => item.name.endsWith(`.${symbol}`));
      if (candidates.length > 1) throw new Error(`Symbol "${symbol}" is ambiguous. Use one of: ${candidates.map((item) => item.name).join(', ')}.`);
      signatures = candidates;
    }
    if (!signatures.length && !unread.some((item) => item.symbol === symbol || item.symbol.endsWith(`.${symbol}`))) {
      throw new Error(`No symbol "${symbol}" found in ${path}. Readable symbols: ${extraction.signatures.map((item) => item.name).join(', ') || '(none)'}.`);
    }
    unread = unread.filter((item) => item.symbol === symbol || item.symbol.endsWith(`.${symbol}`) || item.symbol === '*');
  }

  return {
    parameters: signatures.map((item) => ({ symbol: item.name, kind: item.kind, parameters: item.parameters.map((parameter) => describe(parameter, enums)) })),
    dependencies: { advice: 'Candidates only, read from imports. Report your own tags.', imports: ioImports(source) },
    mockingConventions: await mockingConventions(root, session.snapshots, session.state.relatedTestFiles),
    unreadSymbols: unread,
  };
}
