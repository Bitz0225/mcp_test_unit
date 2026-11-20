import { readFileSync } from 'node:fs';
import * as z from 'zod/v4';

const tagSchema = z.object({
  id: z.string().min(1),
  meaning: z.string().min(1),
  useWhen: z.string().min(1),
});

const entrySchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  description: z.string().min(1),
  appliesTo: z.array(z.string().min(1)).min(1),
  alsoRequires: z.array(z.string().min(1)).optional(),
  minCount: z.number().int().positive(),
});

const catalogSchema = z.object({
  categories: z.array(z.object({ id: z.string().min(1) })).min(1),
  tags: z.array(tagSchema).min(1),
  entries: z.array(entrySchema).min(1),
});

const catalog = catalogSchema.parse(JSON.parse(readFileSync(new URL('../standards-catalog.json', import.meta.url), 'utf8')));
const tagIds = catalog.tags.map((tag) => tag.id);
const knownTags = new Set(tagIds);
const categoryList = catalog.categories.map((category) => category.id);
const categoryIds = new Set(categoryList);

function unique(values: string[]): boolean {
  return new Set(values).size === values.length;
}

if (!unique(tagIds) || !unique(catalog.entries.map((entry) => entry.id)) || !unique(categoryList)) {
  throw new Error('Standards catalog contains duplicate identifiers.');
}
for (const entry of catalog.entries) {
  if (!categoryIds.has(entry.category) ||
      entry.appliesTo.some((tag) => tag !== 'any' && !knownTags.has(tag)) ||
      entry.alsoRequires?.some((tag) => !knownTags.has(tag))) {
    throw new Error(`Standards catalog entry ${entry.id} has an unknown category or tag.`);
  }
}

export function tagVocabulary(): { id: string; meaning: string; useWhen: string }[] {
  return catalog.tags.map(({ id, meaning, useWhen }) => ({ id, meaning, useWhen }));
}

export function selectStandards(reportedTags: string[]): {
  tags: string[];
  standards: { id: string; category: string; description: string; minCount: number }[];
} {
  const unknown = [...new Set(reportedTags.filter((tag) => !knownTags.has(tag)))];
  if (unknown.length) throw new Error(`Unknown applicability tag(s): ${unknown.join(', ')}. Valid tags: ${tagIds.join(', ')}.`);
  const selected = new Set(reportedTags);
  return {
    tags: tagIds.filter((tag) => selected.has(tag)),
    standards: catalog.entries
      .filter((entry) =>
        (entry.appliesTo.includes('any') || entry.appliesTo.some((tag) => selected.has(tag))) &&
        (!entry.alsoRequires || entry.alsoRequires.every((tag) => selected.has(tag))),
      )
      .map(({ id, category, description, minCount }) => ({ id, category, description, minCount })),
  };
}
