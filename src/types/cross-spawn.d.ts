declare module 'cross-spawn' {
  import type { ChildProcess, SpawnOptions } from 'node:child_process';

  // Only the spawn signature used by the test runner is declared here.
  export default function spawn(command: string, args: string[], options: SpawnOptions): ChildProcess;
}
