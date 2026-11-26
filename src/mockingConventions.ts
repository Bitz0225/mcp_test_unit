import { snapshotKey } from './paths.js';
import type { Snapshots } from './sessionSchema.js';
import { readDevDependencies } from './testRunner/adapter.js';

export type FileConventions = { filePath: string; packages: string[]; mockClasses: string[]; fakeClasses: string[]; generatedMocks: boolean };
export type MockingConventions = {
  /** `mockito` / `mocktail` from pubspec dev_dependencies; `unknown` when the manifest cannot be read. */
  declaredPackages: string[] | 'unknown';
  /** Only the related-test snapshots are scanned, so an empty list means unknown, not none. */
  files: FileConventions[];
};

const MOCK_PACKAGES = ['mockito', 'mocktail'];
const unique = (items: string[]) => [...new Set(items)].sort();

/** Scans the saved text of related tests. Pure: the same snapshots always give the same answer. */
export function scanSnapshots(snapshots: Snapshots, relatedTestFiles: string[]): FileConventions[] {
  const files: FileConventions[] = [];
  for (const filePath of [...relatedTestFiles].sort()) {
    const key = snapshotKey(snapshots, filePath);
    const text = key === undefined ? null : snapshots[key];
    if (text == null) continue;
    const code = text.replace(/\r\n?/g, '\n').replace(/^\s*\/\/.*$/gm, '');
    files.push({
      filePath,
      packages: unique([...code.matchAll(/package:(mockito|mocktail)\//g)].map((match) => match[1]!)),
      mockClasses: unique([...code.matchAll(/\bclass\s+(\w+)\s+(?:extends|with)\s+Mock\b/g)].map((match) => match[1]!)),
      fakeClasses: unique([...code.matchAll(/\bclass\s+(\w+)\s+(?:extends|with)\s+Fake\b/g)].map((match) => match[1]!)),
      generatedMocks: /@Generate(?:Nice)?Mocks\s*\(/.test(code),
    });
  }
  return files;
}

export async function mockingConventions(projectRoot: string, snapshots: Snapshots, relatedTestFiles: string[]): Promise<MockingConventions> {
  const dev = await readDevDependencies(projectRoot);
  return { declaredPackages: dev === null ? 'unknown' : dev.filter((name) => MOCK_PACKAGES.includes(name)), files: scanSnapshots(snapshots, relatedTestFiles) };
}
