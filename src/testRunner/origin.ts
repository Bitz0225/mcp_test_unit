import { fileKey } from '../testProtection.js';

const FRAME = /((?:package:\S+|file:\/\/\S+|\S+)\.dart)(?::|\s)\s*\d+:\d+/;

/** Decodes the location of the first stack frame of a Dart stack trace. */
function topFrameLocation(stackTrace: string): string | undefined {
  for (const line of stackTrace.split(/\r?\n/)) {
    const frame = FRAME.exec(line.trim());
    if (!frame) continue;
    const raw = frame[1]!.replace(/^file:\/+/, '');
    try { return decodeURIComponent(raw).replace(/\\/g, '/'); } catch { return raw.replace(/\\/g, '/'); }
  }
  return undefined;
}

/** True when the first frame of the stack trace is in the target source file (path relative to the project root). */
export function exceptionOriginatesIn(stackTrace: string | undefined, targetPath: string): boolean {
  if (!stackTrace) return false;
  const location = topFrameLocation(stackTrace);
  if (!location) return false;
  const target = fileKey(targetPath);
  const found = location.toLowerCase();
  if (found.startsWith('package:')) {
    const inPackage = found.slice(found.indexOf('/') + 1);
    return target === inPackage || target === `lib/${inPackage}`;
  }
  return found === target || found.endsWith(`/${target}`);
}
