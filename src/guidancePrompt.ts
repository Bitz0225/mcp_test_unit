import type { McpServer } from '@modelcontextprotocol/server';

// Workflow guidance only (guide §5.1, §5.2, §10). It describes the order; the server's rejections remain the enforcement.
// It must never contain standards-catalog content (guide §7): the catalog is served only through get_applicable_standards.
export const WORKFLOW_GUIDANCE = `You are using the Unit Test Helper MCP server to unit test ONE source file, test first. You reason and write the tests and the implementation; the server supplies facts and standards, enforces the order, verifies your claims, protects existing tests, and tracks progress. Unit tests only: widget, integration, and end-to-end tests are out of scope.

Every response states currentPhase and nextStep. Follow nextStep. If a call is rejected, read why, fix that, and retry; never work around a rejection. If unsure where you are, call get_status with the session identifier. To drop a broken or abandoned session, ask the human and call cancel_session; never delete session files by hand.

## Order

1. create_session: title, the requirements as given by the human, and targetPath (one source file, relative to the project root). Keep the returned identifier. If a session for this target already exists, tell the human and let them decide to continue it (use its identifier) or delete it.
2. find_related_tests (phase discover): the server infers language, framework, test directory and base command, and lists related tests. If configuration is ambiguous or needs input, ask the human and pass their answers to configure_session, then call find_related_tests again. Never invent a test command; a Generic command is confirmed by the human through the client.
3. run_tests (still discover): records the whole-suite baseline. Pre-existing failures are recorded, not blamed on you. The session moves to propose.
4. get_applicable_standards (propose): report the tags that describe the target; you receive the matching checklist.
   - Optional, Dart and Flutter only: suggest_test_data (propose, or in red before you write a test) returns boundary values for the target's parameters, I/O import advice and the project's mocking style. They are ideas to place into your report or tests; it changes nothing.
5. submit_coverage_report: give every listed standard exactly one decision (covered with cited existing tests, missing with proposed tests, or not-applicable with a reason), the requirement-derived tests, and, in alter mode, an impact entry for every related test (unaffected or needs-modification, with reasons). Mark a proposed test as a guard (guard: { reason }) only when it protects a rule that correct code always meets, so it can never fail first; the human approves guards with the plan, and Generic mode has none. Fix every correction and resubmit until accepted. If you change the tags, resubmit the report.
6. suggest_additional_tests: the human decides through the client whether the coverage is enough. On stop, the server compiles the accepted report into a draft plan and moves to approval. On keep-looking you receive the human's comment and the report is cleared: add tests for what it names, resubmit the report, and call this tool again. Never decide for the human that coverage is enough.
7. approve_plan: show the human the approval view (tags, evidence, waivers, impact, behaviors), then call approve_plan. The human decides through the client; you never decide for them. A rejection returns to propose with the human's comment: revise and resubmit.
8. The cycle, one behavior at a time, in approved order:
   - Before start_cycle: if the behavior's test needs a function or type that does not exist yet, add it to the source file now as a stub that throws (for example UnimplementedError). start_cycle locks the source file for Red, and a test that does not compile is a broken Red.
   - start_cycle (ready): starts the next pending behavior (or the one you name by its ID).
   - Red: write_test_file with the COMPLETE content of the behavior's bound test file. Do not touch the target source file. Adding a test: only add lines, never change or delete existing ones. Call verify_red; the new or modified test must fail for the right reason (an assertion, or an error thrown from the target source file). A guard test is the exception: it must pass.
   - Green: implement only what the active behavior needs, then call verify_green. Do not build ahead for later behaviors: their tests would then pass in Red and be rejected. For a guard test there is nothing to implement. The target test must pass and locked tests must stay unchanged.
   - Refactor: clean up without changing behavior, then call verify_refactor. The behavior is done; the session returns to ready.
   - run_tests in red, green or refactor is optional feedback. The verify tools always run their own tests.
9. When the last behavior is done, the response carries the final summary (including any test diffs and out-of-scope warnings) and the session file is deleted. Give the summary to the human. get_status then reports that the session finished or never existed.

## When an existing test breaks (verify_green or verify_refactor reports impacted tests)

Decide which it is:
- A regression: fix the implementation, then verify again.
- Obsolete by the requirement: call amend_plan with a repair (or modify) behavior that names the test and the requirement it traces to. The human confirms the proposal, then decides it through approve_plan. Approved repairs run first: start_cycle starts a repair in green, where write_test_file updates that test; then the paused behavior resumes.
Use amend_plan the same way when you discover a new behavior that the plan needs. Approved behaviors cannot be changed.

## Boundaries

- Never edit test files except through write_test_file for the active behavior. Never change locked or protected tests to make a check pass.
- Never edit, create, or delete files in test_sessions/ yourself.
- Never claim tests pass or fail without the server's run; the server only runs the project's base test command.
- Never ask the server to run other commands, write source code, fetch documents, or act on version control.
- In Generic mode, responses carry a reduced-guarantees note: results come from the suite's exit code, and Red needs a passing baseline.`;

export function registerGuidancePrompt(server: McpServer): void {
  server.registerPrompt('unit_test_workflow', {
    title: 'Unit test workflow',
    description: 'The order in which to use this server\'s tools for one test-first unit-testing session, and the boundaries to respect.',
  }, () => ({ messages: [{ role: 'user', content: { type: 'text', text: WORKFLOW_GUIDANCE } }] }));
}
