import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Case-insensitive, slash-normalized comparison key for a path or file: URL. */
export function fileKey(path: string): string {
  return decodeFileUrl(path).replace(/\\/g, '/').toLowerCase();
}

// AI-supplied paths may start with "file:" without being valid URLs; compare those as plain text instead of throwing.
function decodeFileUrl(path: string): string {
  if (!path.startsWith('file:')) return path;
  try { return fileURLToPath(path); } catch { return path; }
}

/** The key under which `map` stores `path`, compared case-insensitively; undefined when absent. */
export function snapshotKey(map: Record<string, unknown>, path: string): string | undefined {
  return Object.keys(map).find((key) => fileKey(key) === fileKey(path));
}

/** Identity of one test: its file plus its full name. Persisted in session files; keep the format stable. */
export const testIdentity = (filePath: string, name: string): string => `${fileKey(filePath)}\0${name}`;

/** True when `child` is `parent` or lies inside it. Case-sensitive on POSIX; lowercase both sides to ignore case. */
export function within(parent: string, child: string): boolean {
  const from = relative(parent, child);
  return !isAbsolute(from) && from !== '..' && !from.startsWith(`..${sep}`);
}

/** Text-only check that a relative path is normalized and sits under `directory`. No filesystem access. */
export function isNormalizedPathUnder(path: string, directory: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  const prefix = directory.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  return !normalized.startsWith('/')
    && !/^[a-z]:/i.test(normalized)
    && !normalized.split('/').some((part) => !part || part === '.' || part === '..')
    && normalized.toLowerCase().startsWith(`${prefix}/`);
}
