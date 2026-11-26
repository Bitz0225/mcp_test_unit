# Unit Test Helper MCP Server implementation checklist

Updated: 2026-11-23. Overall status: Milestones 0–9 verified; owner signed off Milestones 8 and 9 on 2026-11-21. The refactor, the Milestone 10 guidance prompt and the Generic note fix were merged into `main` through PR #1 (`5b090d4`). Owner signed off Milestone 10 on 2026-11-23 with a recorded deviation: the walkthrough ran from start to 19 of 22 behaviors but did not reach `done` (see V-006). `ping` and `npm run call` removed. Next: walkthrough follow-ups and backlog items the owner names.

## Purpose and scope

- Purpose: implement the unit-test workflow MCP server specified by `guide.md`, so an AI can discover relevant tests, propose and obtain approval for a test plan, and work through a verified Red → Green → Refactor cycle while protecting existing tests.
- Success criteria: all v1 milestones in guide §8.2 pass their exit criteria in order; behavior stays within guide §§1–10; user-facing claims are backed by executed checks or clearly labeled static evidence.
- In scope: TypeScript with the official MCP SDK; v1 tools, session lifecycle, adapters (Dart/Flutter Full and Generic fallback), standards catalog, phase enforcement, test protection, and guidance prompt described in the guide.
- Sources: user request to track this implementation; `guide.md` v0.17, especially §§1–10 and §8.2. The guide is the implementation specification, not evidence that behavior exists.

### Verified facts

| Fact | Evidence | Verification method |
| --- | --- | --- |
| At initial checklist creation the repository contained only `guide.md`; it now has an npm manifest, MCP entrypoint, and test-runner sources. | Initial and current workspace file listings | Static file listing |
| The guide defines ordered milestones 0–10 with a gate before each later milestone; milestone 11 is explicitly extras after core stability. | `guide.md` §8.2 | Read full section |
| The guide lists no active open questions; deferred work is recorded in §11. | `guide.md` §13 and §11 | Read full sections |
| The server must handle unit tests only; widget, integration, and end-to-end tests remain outside its managed scope. | `guide.md` §§2, 9.2 | Specification review |
| Tool operations are constrained to safe project-root paths, test-directory writes, server-built test-command narrowing, and time-limited test runs. | `guide.md` §9.4 | Specification review |
| Milestone 0 commands passed: `npm install`, `npm run inspect`, and `npm run call`. | User confirmation on 2026-11-10 | User-reported executed results |
| Dart and Flutter CLIs work in the owner's PowerShell; Flutter 3.47.9 and Dart 3.13.7 report successfully. The restricted agent shell still cannot demonstrate Flutter execution. | Owner-provided `flutter doctor` output (2026-11-11); agent-run Dart version; prior restricted Flutter invocation | Environment/CLI check |
| Human decision: Milestone 1 builds the runner service; register the `run_tests` MCP tool after session/configuration support. The guide and AGENTS milestone maps were aligned to this decision. | User decision (2026-11-10, reaffirmed 2026-11-11); `guide.md` §§8.1–8.2; `AGENTS.md` §3 | User decision and document update |
| `cross-spawn` is the only added runtime dependency for process launch, approved by the owner. It handles Windows `.bat`/`.cmd` launchers; this is needed for Flutter's `flutter.bat` entry point while avoiding shell execution in the runner API. | Owner approval on 2026-11-11; `src/testRunner/process.ts`; package metadata | User decision and code inspection |
| Milestone 2 tools use the MCP server's working directory as the configured project root; callers cannot supply an arbitrary root path. | Owner decision (2026-11-11); `src/index.ts` | User decision and code inspection |

### Confirmed decisions

| Decision | Confirmation source |
| --- | --- |
| Use the guide's v1 scope and milestone order for this implementation checklist. | User asked to track implementation; `guide.md` §§1, 8 |
| TypeScript and the official MCP SDK; Dart/Flutter Full adapter plus Generic fallback. | `guide.md` §13 decision log |
| One target per session, human approval before test writes, and a read-only server-hosted standards catalog. | `guide.md` §§3, 5, 7, 9, 13 |
| Milestone 0 uses npm, official MCP TypeScript SDK v2, stdio, and MCP Inspector CLI. | User confirmed the proposed Milestone 0 setup on 2026-11-10 |
| Build the runner/adapter service in Milestone 1; register the `run_tests` MCP tool after session and trusted command configuration exist in Milestone 3. | User selected this on 2026-11-10 and reaffirmed on 2026-11-11; reflected in `guide.md` and `AGENTS.md` |
| Test runs use a fixed five-minute process timeout initially. | User selected this default on 2026-11-10 |
| Retain `cross-spawn` for Windows-safe process launch. | User approved on 2026-11-11 |
| Resolve the configured project root from the MCP server's working directory, rather than tool input. | User selected this during Milestone 2 on 2026-11-11 |
| Refuse distinct target paths that normalize to the same session identifier and name both paths in the error. | User selected this during Milestone 2 on 2026-11-11; recorded in `guide.md` §5.3 and §13 |
| Snapshot every approved bound file at approval; retain `ping` through Milestone 10 and remove it afterward. | Owner accepted the documentation audit plan on 2026-11-17; `guide.md` v0.16 |

## Questions and blockers

The guide's §13 has no open questions. The following repository-level decisions/evidence gaps need owner resolution before Milestone 1 can be marked complete.

| ID | Question or proposed choice | Affected requirements/work | Answer and source | Status |
| --- | --- | --- | --- | --- |
| Q-M1-001 | Resolved: defer MCP registration to Milestone 3; Milestone 1 owns the runner service and adapters. | REQ-002; guide §§8.1–8.2; AGENTS.md §3 | Owner reaffirmed the earlier human decision; both milestone maps updated. | Resolved |
| Q-M1-002 | Resolved: full-adapter CLI demonstration completed in the owner's PowerShell. | REQ-002 / V-007 | Owner provided successful output from `scripts/verify-flutter-adapter.ps1`: pass, assertion failure, and setup/compile error all classified as expected. | Resolved |
| Q-M1-003 | Resolved: retain `cross-spawn` for Windows `.bat`/`.cmd` launcher handling. | REQ-002 / process execution | Owner approved on 2026-11-11; decision recorded in `guide.md` §13. | Resolved |
| Q-M2-001 | Resolved: refuse distinct target paths that normalize to the same session identifier. | REQ-003 / session naming | Owner decision on 2026-11-11; `guide.md` §5.3 and §13 updated. | Resolved |

## Requirements

- [x] Agent workflow: apply Engineering Suite Ponytail while implementing and check off the corresponding checklist task when finished.
  - Evidence: The owner invoked Engineering Suite Ponytail in an earlier refactor request. The current `AGENTS.md` does not contain a standing Ponytail rule in §2.

- [x] REQ-001 [verified] Establish the MCP server skeleton and callable inspection-client tool before implementing workflow behavior.
  - Why: prove the server/client connection first.
  - Source: `guide.md` §8.2, Milestone 0; §13 decision log.
  - Dependencies: none.
  - Acceptance: inspection client lists and successfully invokes the trivial tool.
  - Verification plan: run the configured server and invoke the tool from the named inspection client; capture observed response.
  - Evidence: User confirmed `npm install`, `npm run inspect`, and `npm run call` passed; the server exposes `ping` in `src/index.ts`.

- [x] REQ-002 [verified] Run tests through framework adapters with structured results, correct failure classification, safe narrowing, and timeouts.
  - Why: later phases need trustworthy test evidence and Valid Red checks.
  - Source: `guide.md` §§5.4, 5.6, 6.11, 8.2 Milestone 1, 9.4.
  - Dependencies: REQ-001.
  - Acceptance: Dart/Flutter distinguishes pass, assertion failure, and setup error; Generic mode reports reduced guarantees and uses exit-code results; commands are derived from the configured base command with server-built narrowing and five-minute timeouts; widget failures are warnings; the runner service is ready for `run_tests` registration in Milestone 3.
  - Verification plan: `npm test`; `scripts/verify-flutter-adapter.ps1` for real Flutter pass, assertion, and setup-error runs; focused tests for timeout, narrowed run, Generic mode, and widget warning behavior.
  - Evidence: Runner and adapter service implemented in `src/testRunner/`; `npm test` passed all seven focused tests; owner ran `scripts/verify-flutter-adapter.ps1` with Flutter 3.47.9 and supplied output showing pass (exit 0), assertion failure (`failureKind: assertion`), and compile failure (`failureKind: setup`). The adapter returned `framework: flutter`, `timedOut: false`, and expected structured results for each case. Tool registration is intentionally deferred by owner decision.

- [x] REQ-003 [verified] Persist and retrieve one-target sessions as readable single JSON files, refusing collisions.
  - Why: workflow state and snapshots must survive tool calls without overwriting another session.
  - Source: `guide.md` §§4, 5.3, 6.1, 6.13, 8.2 Milestone 2, 9.4.
  - Dependencies: REQ-001.
  - Acceptance: session JSON has summary, state, and snapshots; identifier maps to the file name; create/read round trip succeeds; same-target collision is refused with continue-or-delete guidance; writes and deletion stay in `test_sessions/` and affect only server-owned session files.
  - Verification plan: test serialization/readback, path-derived naming, collision, malformed/missing session handling, and safe directory boundaries.
  - Evidence: `src/sessionStore.ts`, `src/tools/createSession.ts`, `src/tools/getStatus.ts`; `npm test` passes 15 tests, including create/readback, JSON section order, snake-case naming, same-target continuation guidance, distinct-target name collision refusal, damaged JSON, symlink boundary, and both registered tool handlers. The server binds the project root to its working directory per owner decision. Distinct-target collision behavior is recorded in `guide.md` §5.3 and §13.

- [x] REQ-004 [verified] Discover related tests and configuration, snapshot related test files, and establish a whole-suite baseline before proposing a plan.
  - Why: plans must reflect the existing project and distinguish pre-existing failures.
  - Source: `guide.md` §§5.2–5.5, 6.2–6.3, 8.2 Milestone 3, 9.5.
  - Dependencies: REQ-002, REQ-003.
  - Acceptance: related unit tests are listed with names cross-checked against baseline where supported; configuration is inferred only when evidence supports it and otherwise requests human input; snapshots, mode (`new`/`alter`), and full-suite baseline are recorded; discovery does not write project files.
  - Verification plan: fixtures for Dart/Flutter conventions, ambiguous/missing config, new/alter modes, baseline pass/failure, widget exclusion, and read-only behavior.
  - Evidence: `src/discovery.ts`, the three registered discovery tools, and `test/discovery*.test.js`; `npm test` passed 21 tests, including Flutter manifest inference, related test extraction, exact snapshots, ambiguous hints, new/alter modes, Generic human configuration, a failing baseline, phase gating, a registered-tool walkthrough, and filtering runner loading entries from discovered test names. Owner-run `scripts/verify-discovery.mjs` output after the fix showed phase `propose`, mode `alter`, `test/pass_test.dart` with exactly `passes`, baseline exit 1, five results, and PASS. The fixture intentionally includes failing tests, so exit 1 is recorded as a pre-existing baseline. Owner-run Inspector output listed all three new tools and their input schemas.

- [x] REQ-005 [verified] Serve a tag-filtered, read-only view of the server-hosted standards catalog.
  - Why: give the AI applicable standards without allowing client-side edits or exposing internal matching metadata.
  - Source: `guide.md` §§3, 6.4, 7, 8.2 Milestone 4.
  - Dependencies: REQ-004.
  - Acceptance: filters return exactly the matching entries, including all entries when all tags match; unknown tags report the valid vocabulary; tool inputs cannot modify catalog contents; responses omit internal matching fields, `ideas`, total count, and full-catalog status; starter categories/counts meet §7.
  - Verification plan: catalog-content and tag-filter tests, empty/unknown tags, and mutation attempts.
  - Evidence: `src/standardsCatalog.ts`, `src/tools/getApplicableStandards.ts`, `standards-catalog.json`, and `test/standards*.test.js`; `npm test` passed 25 tests, including catalog counts, tag matching, `alsoRequires`, universal `any`, full-match output, invalid tags, phase gating, persistence, and read-only projections. Agent-run `npm run inspect` was blocked by the uncached Inspector package (`ENOTCACHED`); owner-run Inspector output lists `get_applicable_standards` with required `identifier` and `tags` inputs.

- [x] REQ-006 [verified] Validate coverage reports for completeness and consistency without making semantic coverage judgments.
  - Why: catch incomplete or contradictory submissions while leaving semantic reasoning to the AI.
  - Source: `guide.md` §§3, 5.1, 6.5, 9.3, 10.2, 8.2 Milestone 5.
  - Dependencies: REQ-005.
  - Acceptance: every applicable standard has exactly one covered/missing/not-applicable result with required evidence/reason; partial covered gaps have enough concrete proposals to fill the shortfall, while missing entries need at least one; requirement-derived tests are accounted for; Full alter-mode impact assessment covers every related test exactly once; Generic names are checked against saved snapshots with an explicit completeness limitation; invalid reports are rejected with actionable guidance.
  - Verification plan: valid report plus missing, duplicate, unknown, unsupported, inconsistent, and incomplete alter-mode cases.
  - Evidence: `src/coverageReport.ts`, `src/tools/submitCoverageReport.ts`, and `test/coverageReport.test.js`; `npm test` passed 33 tests, including Full and Generic accepted reports, partial gaps, missing proposals, duplicate and unknown standards, invalid citations, name collisions, impact reasons and completeness, retagging invalidation, persistence, and registered-handler phase gating. Agent-run `npm run inspect` returned `ENOTCACHED`; owner-run Inspector output lists `submit_coverage_report` with required `identifier`, `standards`, `requirementTests`, and `impact` inputs and their nested schemas.

- [x] REQ-007 [verified] Compile an accepted report into a draft plan and require human approval before any test write.
  - Why: make test intent reviewable and prevent the AI from approving its own plan.
  - Source: `guide.md` §§3, 5.1–5.2, 6.6–6.7, 8.2 Milestone 6.
  - Dependencies: REQ-006.
  - Acceptance: draft behaviors retain their source; approval view includes tags, evidence, waivers, impact, and behaviors; unapproved plans block test writes/cycle start; phase-invalid calls report current phase and next step.
  - Verification plan: plan compilation, approve/reject path, attempted self-approval, write-before-approval, and phase-gating checks.
  - Evidence: `src/plan.ts`, `src/tools/suggestAdditionalTests.ts`, `src/tools/approvePlan.ts`, and `test/plan.test.js`. Owner-run `npm test -- test/plan.test.js` passed all 5 focused tests; owner-run `npm test` passed all 38 tests; owner-run `npm run inspect` listed both new tools and their input schemas. Tests show accepted-report-only compilation, source labels, approval view, human approval collected by MCP elicitation (guide v0.18 replaced the earlier `humanConfirmed` flag), editable-plan validation, plan lock, rejection back to `propose`, and out-of-phase guidance. No test-write or cycle tool exists before Milestone 7; the locked-plan state and `approval` phase are its gate.

- [x] REQ-008 [verified] Enforce one-behavior-at-a-time Red → Green → Refactor cycles with test-write boundaries and snapshot-based protection.
  - Why: verify tests fail for the intended reason and prevent unauthorized edits to existing or locked tests.
  - Source: `guide.md` §§3, 5.2, 5.5, 6.9–6.14, 8.2 Milestone 7, 9.4.
  - Dependencies: REQ-002, REQ-007.
  - Acceptance: only one active cycle; writes stay in the test directory; Red addition-only rule is enforced; modified tests fail on old code; Valid Red is classified appropriately; locked/protected edits block verification; target results and full-suite results are checked; out-of-scope failures warn without blocking; Generic limitations are explicit.
  - Verification plan: add/modify behaviors, valid and suspicious Red, tampering, path escape, Green/Refactor pass and failure, unrelated/widget failure warning, and Generic mode.
  - Evidence: `src/cycle/` (one module per tool since the 2026-11-21 refactor; previously `src/cycle.ts`), `src/testProtection.ts`, six registered cycle/feedback tool handlers, `test/cycle.test.js`, `test/cycleGates.test.js`, and `test/testProtection.test.js`. Owner-run `npm test` passed all 46 tests after the Generic fixture and phase-guidance test corrections. Owner-run `npm run inspect` listed all 15 tools and their schemas. Owner-run `node --import tsx fixtures/flutter-cycle-demo.js` (now `scripts/`) printed `PASS Milestone 7 Flutter Red Green Refactor`. The tests demonstrate phase gating, Valid Red and source guard, addition-only and locked/protected-file checks, reference comparison, Generic cycle completion, and reference update. The Flutter demo demonstrates real Full-adapter Red, Green, and Refactor runs. Impacted-test pausing is implemented; its amendment and repair path belongs to REQ-009.

- [x] REQ-009 [verified] Route impacted existing tests through a human-approved plan amendment and repair behavior.
  - Why: intentional requirement changes can make existing tests obsolete, but must not silently weaken protection.
  - Source: `guide.md` §§3, 5.2, 5.5 Path B, 6.8, 8.2 Milestone 8.
  - Dependencies: REQ-008.
  - Acceptance: failures identify impacted tests; amendments state a reason and traced requirement, require approval, preserve existing approved behaviors, suspend and resume the cycle; repair begins in Green and is verified.
  - Verification plan: regression versus intended behavior change, unapproved amendment, behavior removal/weakening attempt, and approved repair flow.
  - Evidence: `src/amendPlan.ts` (`amendPlan`, `validateAmendment`, `decideAmendment`), `src/tools/amendPlan.ts`, `src/tools/approvePlan.ts`, and repair handling in `src/cycle/start.ts`, `green.ts`, `refactor.ts`; `test/amendPlan.test.ts`. 2026-11-21 on macOS with Flutter 3.50.1 / Dart 3.14.0: `npx tsc --noEmit --noUnusedLocals` clean; `npm test` 69 passed, 0 failed; `node --import tsx scripts/flutter-amendment-demo.js` printed `PASS Milestone 8 Flutter amendment and repair`; `npm run inspect` listed all 16 tools including `amend_plan`. Owner signed off on 2026-11-21.

- [x] REQ-010 [verified] Delete only the completed session's own file after returning its final summary.
  - Why: finish the session lifecycle without touching project source or tests.
  - Source: `guide.md` §§5.1, 5.3, 8.2 Milestone 9, 9.4.
  - Dependencies: REQ-003, REQ-008.
  - Acceptance: completion returns the final summary once, then removes only the matching session JSON; interrupted sessions remain inspectable as specified.
  - Verification plan: completion/deletion ordering, unrelated session preservation, and source/test preservation.
  - Evidence: `deleteSession` in `src/sessionStore.ts` and `completeSession` in `src/sessionCleanup.ts`; both `done` paths (`verifyRefactor` in `src/cycle/refactor.ts`, empty-plan approval in `decidePlan` in `src/plan.ts`) return `finalSummary` plus `sessionFileDeleted`, then delete only `test_sessions/<id>.json`; a failed delete is reported via `cleanupError`. `npm test` 69 passed, including a Generic cycle that ends with an empty `test_sessions/` and untouched test and source files, and store tests for unrelated-session preservation and invalid/missing identifiers. Flutter cycle and amendment demos (2026-11-21, Flutter 3.50.1) both reached `done` and printed PASS. Owner signed off on 2026-11-21.

- [x] REQ-011 [verified with owner waiver] Provide a guidance prompt that leads a fresh AI session through the prescribed workflow and boundaries.
  - Why: make the tool sequence usable without weakening server enforcement.
  - Source: `guide.md` §§5.1–5.2, 8.2 Milestone 10, 10.
  - Dependencies: REQ-002 through REQ-010.
  - Acceptance: prompt describes the ordered workflow and next steps, omits catalog contents, and contradicts no scope or safety boundary; a fresh AI session can complete a workflow using prompt plus tools.
  - Verification plan: inspect prompt against guide §§5, 9, 10 and perform a fresh-session walkthrough.
  - Evidence:
    - Code: `src/guidancePrompt.ts` registers the `unit_test_workflow` prompt.
    - Tests: `test/guidancePrompt.test.ts` checks the order, the boundaries and that no catalog content is present. `npm test` 75/75.
    - Inspector: `prompts/list` shows `unit_test_workflow`.
    - Merged into `main` through PR #1 (`5b090d4`).
    - Fresh-session walkthrough (V-006), 2026-11-23: passed on owner waiver, see V-006 and the walkthrough findings below. Owner signed off Milestone 10.

### Dispositions

| Item or ID | Disposition | Reason | Decision source |
| --- | --- | --- | --- |
| Multi-target sessions | Deferred / excluded from v1 | v1 has one target per session. | `guide.md` §9.2 and §11 |
| Session recovery, abandoned-session cleanup/expiry, persistent project settings | Deferred | v1 assumes uninterrupted sessions; existing files remain inspectable. | `guide.md` §§5.3, 11, 13 |
| Test-level change detection; project/client-supplied standards | Deferred | v1 uses snapshot + diff and server-shipped catalog. | `guide.md` §§5.5, 7, 11, 13 |
| Issue-tracker requirement fetching, expanded catalog, other adapters/extensions | Deferred until core is stable | Extras are outside v1 and follow the “new tool or opt-in setting” boundary. | `guide.md` §§8.2 Milestone 11, 11 |
| Human-controlled planning loop (the human can stop repeated `get_applicable_standards` / `suggest_additional_tests` rounds) | Deferred to a later version | Requested by the owner after the first Milestone 10 walkthrough attempt (2026-11-23). | `guide.md` §11 (v0.20) |
| Widget, integration, and end-to-end test management | Excluded | The server handles unit tests only; widget results may appear as non-blocking warnings in full-suite runs. | `guide.md` §§2, 5.5, 9.2 |

## Intended workflow

Execution view (proposed by the guide; commands/client are not yet established): human/developer configures the MCP server and inspection client → AI invokes the phase-allowed MCP tool → human reviews and approves plans/amendments → server runs only the inferred base test command with server-built narrowing → tools return structured status/evidence. Tool calls outside their phase fail with current phase and a suggested next step.

Application view (proposed): MCP entrypoint → single-purpose tool handler → phase/session validation → session store, read-only catalog, filesystem boundary, or framework adapter → structured response and persisted state where specified. Test-runner adapter → base test command plus server-generated filters → parsed results/classification → session baseline or phase evidence. Tool failures return concise actionable errors; Generic mode reports reduced guarantees.

| Step / requirement IDs | Current or proposed | Caller and invoked tool/layer | Input | Output | Side effects and failure behavior |
| --- | --- | --- | --- | --- | --- |
| REQ-001–REQ-011 | Proposed | Human/AI → MCP tools; human approves plans and amendments | Task, requirements, target, tags, report, behavior, phase action | Status, plan, test results, evidence | Session JSON writes; bounded test processes; rejects unsafe paths, wrong phases, inconsistent reports, or unauthorized changes |
| REQ-002, REQ-004, REQ-008 | Proposed | `run_tests` → adapter → configured base command | Session config plus server-built narrowing | Structured results, failure class, baseline/phase evidence | Time-limited process; no free-form shell; whole-suite baseline; out-of-scope failures are warnings |
| REQ-003, REQ-004, REQ-010 | Proposed | Session tools → session store → `test_sessions/` | Target-relative path, state transition | Readable JSON session and snapshots | Refuse collision; server-owned file writes/deletion only |
| REQ-005 | Current | `get_applicable_standards` → catalog | AI applicability tags | Tag vocabulary and all matching catalog entries | Catalog is read-only; responses omit internal matching fields and completeness metadata |
| REQ-007–REQ-009 | Proposed | Plan/cycle tools → phase gate and snapshot/diff checks | Approved behavior and current state | Next phase or actionable rejection | No writes before human approval; block unauthorized protected/locked test changes |

## Safety, security, and testing

### Risks and safeguards

| Requirement IDs / affected boundary | Concrete risk | Safeguard | Verification | Recovery or authorization dependency |
| --- | --- | --- | --- | --- |
| REQ-003, REQ-004, REQ-008, REQ-010 / configured project root and session paths | Malicious or malformed target paths could read/write/delete outside allowed directories. | Canonicalize and constrain paths; session operations stay in `test_sessions/`; test writes stay in the test directory; delete only the server-owned session file. | Boundary tests for traversal, absolute paths, symlinks where applicable, collisions, and unrelated-file preservation. | Existing guide authorizes only these bounded effects; any broader path scope requires an explicit guide decision. |
| REQ-002, REQ-008 / command execution | Untrusted AI input could become arbitrary shell execution or an unbounded process. | Keep executable/argument arrays server-built or explicitly human-confirmed; use `cross-spawn` argument handling for Windows launchers; enforce the fixed timeout. | Inspect command construction and exercise metacharacters as data, timeout, and normal adapter runs. | No recovery needed beyond terminating the bounded process; wider command capability requires specification change. |
| REQ-005 / catalog boundary | Client input could alter trusted standards or retrieve internal matching metadata. | Keep catalog server-hosted and immutable to tools; return only projected entries selected by tags. | Mutation, matching, and response-projection tests. | Catalog updates ship with a server version per guide. |
| REQ-007–REQ-009 / human approval and test protection | AI may bypass review or silently alter tests. | Phase-gate writes; require human approval; compare snapshots and enforce addition-only/locked/protected rules. | Attempt unauthorized calls and file changes and verify rejection with clear guidance. | Restore affected tests or use approved `amend_plan` flow, as specified in `guide.md` §§5.5, 10.2. |
| REQ-010 / persistent session data | Cleanup could delete unrelated project data. | Delete only the completed session's own JSON file after summary generation. | Verify only matching session file disappears. | Interrupted session files remain for user inspection in v1. |

### Verification plan and results

The project uses Node's built-in test runner via `npm test`. Dart/Flutter integration checks require those SDK CLIs to be available; record those results separately. Do not mark a check run unless it has actually been executed.

| Check ID / requirement IDs | Type | Command or method and scenarios | Expected result | Actual result / evidence | Status |
| --- | --- | --- | --- | --- | --- |
| V-001 / REQ-001 | Manual integration | User ran `npm install`, `npm run inspect`, and `npm run call` | Inspector lists `ping`; call returns `pong` | User confirmed all three commands passed. `ping` and `npm run call` were removed on 2026-11-23 after Milestone 10, as decided. | Verified (user-reported) |
| V-002 / REQ-002 | Automated | `npm test` | Adapter command generation, result parsing/classification, widget warning mapping, Generic exit-code behavior, five-minute policy, timeout handling, and safe argument passing work | 7 tests passed on Windows, 0 failed. One earlier combined invocation hit transient `spawn EPERM`; standalone rerun passed. | Passed |
| V-007 / REQ-002 | Adapter integration | `scripts/verify-flutter-adapter.ps1` runs the pass, assertion-failure, and setup-error fixtures through the adapter on Windows | Real runner output is classified correctly on the installed SDK versions, including Windows launcher behavior | Owner-provided output: pass case exit 0; assertion case exit 1 and `failureKind: assertion`; compile case exit 1 and `failureKind: setup`; all three report `framework: flutter`, no timeout, and script PASS. | Passed (user-reported output) |
| V-008 / REQ-003 | Automated + tool-handler demonstration | `npm test` exercises session JSON create/readback and invokes the registered `create_session` and `get_status` handlers | One-target sessions persist under the configured root and status is returned by identifier; collisions and unsafe paths are rejected | 15 tests passed, 0 failed; session-specific cases cover ordered JSON, identifier, current phase, next step, collision guidance, damaged file, and root-boundary symlink refusal. | Passed |
| V-009 / REQ-003 | Manual MCP client inspection | Owner runs `npm run inspect` | The MCP client lists `create_session` and `get_status` with their required inputs | Owner-provided Inspector output lists `ping`, `create_session` (`title`, `requirements`, `targetPath` required), and `get_status` (`identifier` required). | Passed (user-reported output) |
| V-003 / REQ-003, REQ-004, REQ-010 | Automated | Session serialization, path/collision, discovery, baseline, deletion boundaries | State round-trips; unsafe operations rejected; baseline and cleanup match spec | `npm test` 69 passed, 0 failed (2026-11-21), including strict-schema refusal on load and save, and done-path cleanup that deletes only the session file. | Passed |
| V-010 / REQ-004 | Flutter integration | `node --import tsx scripts/verify-discovery.mjs` after `flutter pub get` in the fixture | Full adapter discovers `test/pass_test.dart`, records whole-suite baseline, cross-checks runtime name, and advances to propose | Owner reran the strengthened script: phase `propose`, mode `alter`, related names exactly `passes`, baseline exit 1 with five results, and PASS. The fixture deliberately includes failing tests. | Passed (owner-run evidence) |
| V-011 / REQ-004 | MCP Inspector | `npm run inspect` | Inspector lists `find_related_tests`, `configure_session`, and `run_tests` | Owner-provided Inspector output lists all three names and input schemas. | Passed (owner-run evidence) |
| V-012 / REQ-005 | Automated + MCP Inspector | `npm test`, then `npm run inspect` | Catalog filters exactly, rejects unknown tags, stays read-only, and Inspector lists `get_applicable_standards` with `identifier` and `tags` inputs | `npm test`: 25 passed, 0 failed; direct registered-handler test passed. Agent-run Inspector was blocked by `ENOTCACHED`; owner-run listing shows the tool and both required inputs. | Passed (automated and owner-run evidence) |
| V-004 / REQ-005, REQ-006 | Automated | Catalog filtering/read-only and coverage report validation cases | Correct filtered catalog; inconsistent reports rejected actionably | `npm test`: 33 passed, 0 failed, including focused coverage-report validation and registered-handler tests. | Passed |
| V-013 / REQ-006 | MCP Inspector | `npm run inspect` | Inspector lists `submit_coverage_report` with its required structured report inputs | Agent-run attempt returned `ENOTCACHED`; owner-run output lists the tool, required report arrays, and nested test reference and proposal fields. | Passed (owner-run evidence) |
| V-005 / REQ-007–REQ-009 | Automated + manual workflow | Approval gates, phase transitions, Red/Green/Refactor, tamper checks, amendments and repair | Only approved ordered transitions succeed; protected-test changes block | `npm test` 69 passed; Flutter cycle and amendment demos printed PASS (2026-11-21, Flutter 3.50.1). 2026-11-23: guard tests added; `npm test` 79/79 and both demos PASS again. | Passed |
| V-014 / REQ-008 | Automated + Flutter integration + MCP inspection | `npm test`; `node --import tsx scripts/flutter-cycle-demo.js`; `npm run inspect` | Cycle checks pass; real Flutter Red/Green/Refactor completes; all Milestone 7 tools are listed | 2026-11-21 rerun after the refactor (macOS, Flutter 3.50.1): 69 passed, 0 failed; demo printed `PASS Milestone 7 Flutter Red Green Refactor`; Inspector listed all 16 tools. | Passed |
| V-015 / REQ-009, REQ-010 | Automated + Flutter integration + MCP inspection | `npm test`; `node --import tsx scripts/flutter-amendment-demo.js`; `scripts/verify-flutter-adapter.mjs`; `scripts/verify-discovery.mjs`; `npm run inspect`; `npm run call` | Amendment, separate approval, suspended-cycle repair and resume complete on a real Full adapter; session file removed at done | 2026-11-21 (macOS, Flutter 3.50.1 / Dart 3.14.0): every script printed PASS; Inspector listed 16 tools; `call` returned `pong`. Fixture `pubspec.lock` updated for Flutter 3.50; `runDartTests` now resolves symlinked project roots. | Passed |
| V-006 / REQ-011 | Manual fresh-session walkthrough | Use guidance prompt with tools to finish a session | Fresh session follows workflow and boundaries | 2026-11-23, owner-run on a Flutter project (`lib/cart/discount.dart`). A fresh AI session using the prompt and tools went from `create_session` through approval and completed 19 of 22 behaviors through Red, Green and Refactor; all 19 tests pass. It did not reach `done`: b5, b13 and b22 passed on their first Red run, so `verify_red` rejected them, and v1 has no way to accept or drop them. The criterion "complete a workflow" is therefore not fully met. | Passed (owner waiver); 2026-11-25 Windows rerun reached `done` (see checkpoint) |

## Progress and handoff

- Current work:
  - Milestones 0–10 are signed off; Milestone 10 on owner waiver (V-006).
  - `ping` and `npm run call` are removed; the server lists 17 tools since `suggest_test_data` (2026-11-26; 16 with `cancel_session` on 2026-11-25).
- Remaining verification: none. The four Flutter scripts passed on Windows against `d:\codelutter-adapter` on 2026-11-26.
- Next action: the owner picks from the walkthrough findings below and from guide §11. Nothing in §11 is built until the owner names it.

### Milestone 10 walkthrough findings (2026-11-23)

| # | Finding | State |
| --- | --- | --- |
| W-1 | On protocol revision 2026-07-28 the SDK refuses `elicitInput` mid-request, so `configure_session`, `approve_plan` and `amend_plan` failed. | Fixed: multi-round-trip `inputRequired` flow in `src/humanDecision.ts` |
| W-2 | The approval form shows a Decision field and the client's own Accept/Decline buttons, which reads as two questions. | Fixed: the approval form says Accept sends the chosen Decision; confirmation forms (`configure_session` Generic command, `amend_plan`) first dropped the field, but that let an empty Accept confirm, so they again require `confirm` chosen before Accept |
| W-3 | Error "did not give a decision" did not say what the client sent. | Fixed: the error names the client's action and fields |
| W-4 | The AI used `framework: flutter_test`, which put the session in Generic mode and asked for a command confirmation. | Fixed: `configure_session` treats `flutter_test` as `flutter` (Full adapter), and its description names `dart`/`flutter` |
| W-5 | Tests that pass on their first Red run (b5, b13, b22) are rejected, and v1 cannot accept or drop them, so the session cannot reach `done`. They passed because earlier Green steps implemented more than their own behavior. | Decided A+C (2026-11-23) and implemented: guard tests declared in the coverage report and approved with the plan must pass in Red; the prompt says to implement only the active behavior in Green |
| W-6 | `start_cycle` hashed the source before the AI added the function signatures that the new tests need to compile, and there is no reset, so the first session was abandoned and its file moved by hand on the owner's choice. | Prompt guidance added (throwing stubs before `start_cycle`); session cancel is already in guide §11 |
| W-8 | After the multi-round-trip change, does a client without elicitation still get refused (CLAUDE.md §4)? | Verified: the SDK refuses before anything is recorded, with `-32021` (missing elicitation capability) on 2026-07-28 and a tool error "Cannot request input…" on 2025-era clients (raw stdio check, 2026-11-24) |
| W-9 | Second Windows walkthrough (checkout price calculator, 17 behaviors incl. 5 guard tests): the AI abandoned the first session and deleted its draft files by hand. | Backlog: session cancel, guide §11 (second occurrence, after W-6) |
| W-10 | The AI used a $200 input where the approved plan said $100, because $100 made the fixed-coupon test pass in Red by coincidence. v1 does not match test content to the plan. | Accepted by the owner (2026-11-25); disclosed by the AI; known v1 limit |
| W-11 | The AI moved the intentionally failing fixture tests aside to get a passing baseline. | Fixed: fixture split into the sibling project `d:\code\flutter-adapter`; use a clean project for walkthroughs |
| W-7 | The AI repeated `get_applicable_standards` and `suggest_additional_tests` with no way for the human to stop it. | Fixed 2026-11-26: `suggest_additional_tests` asks the human to stop or keep looking (guide v0.24, §6.6) |

| Checkpoint | Requirement / question IDs | Change, answer, or result | Evidence |
| --- | --- | --- | --- |
| 2026-11-25 | REQ-011 / V-006, W-9–W-11 | Owner-run Windows walkthrough (checkout price calculator) completed all 17 behaviors through Red, Green and Refactor and reached `done`, with 5 approved guard tests (b9, b10, b11, b14, b17). The owner approved the reported deviations. Also: confirmation forms again require `confirm` chosen; debug stderr log removed; Flutter fixture moved to `d:\code\flutter-adapter`. | Owner report; `npm test` 80/80; typecheck clean |
| 2026-11-23 | REQ-006–REQ-008, REQ-011 / W-5, W-6 | Owner decided guard tests plus cycle guidance (A+C). Added `guard: { reason }` to proposed tests and add behaviors, the inverted Red check for guards, `guardTests` in the final summary, and three prompt rules. Guide v0.21; CLAUDE.md and AGENTS.md updated. | `npm test` 79/79, including `test/guard.test.ts` (Full cycle on a fake `dart`; fails on the old `verify_red`) |
| 2026-11-23 | REQ-011 / V-006 | Owner ran the fresh-session walkthrough and signed off Milestone 10 on waiver: 19 of 22 behaviors completed, `done` not reached (findings W-1 to W-7). Removed `ping` and the `npm run call` script. | Owner report; `npm test` 75/75; `npm run inspect` lists 15 tools |
| 2026-11-23 | REQ-007, REQ-009 / V-006 | The first walkthrough attempt was blocked: on protocol revision 2026-07-28 the SDK refuses `ctx.mcpReq.elicitInput` mid-request. `src/humanDecision.ts` now uses the multi-round-trip flow: it returns `inputRequired(...)` and reads the answer from `inputResponses` on the retried call. 2025-era clients go through the SDK's legacy shim. Each answer key is a hash of the question, so an answer is never applied to a changed proposal. | Raw stdio check of `configure_session`: the old code fails with the reported error; the new code completes on both eras (`input_required`, then `human-confirmed`; legacy sends a real `elicitation/create`). `npm test` 75/75; both Flutter demos PASS |
| 2026-11-23 | REQ-011 / V-006 | PR #1 merged into `main`. It adds the `unit_test_workflow` guidance prompt, the Generic note on every error, and shares the cycle impact check. Milestone 10 is waiting for the fresh-session walkthrough. | `5b090d4`; `npm test` 75/75; Inspector `prompts/list` shows `unit_test_workflow` |
| 2026-11-21 | REQ-009, REQ-010 / V-003, V-005, V-014, V-015 | Owner signed off Milestones 8 and 9. Completed the behaviour-preserving refactor (typed strict session schema, shared helpers, `src/cycle/` split, type-checked TS tests) and fixed symlinked-root path matching in `runDartTests`. | `dd9b5e7` on `refactor/typed-session-state`; typecheck clean; `npm test` 69/69; Flutter 3.50.1 demos and verifiers PASS; Inspector lists 16 tools |
| 2026-11-11 | REQ-003 / Q-M2-001 | Added single-file session persistence, `create_session`, `get_status`, and the owner-decided refusal for distinct target paths that normalize to the same identifier. Bound project root to server working directory. | `src/sessionStore.ts`; `src/tools/createSession.ts`; `src/tools/getStatus.ts`; `npm test` → 15 passed, 0 failed; owner decisions; `guide.md` §5.3 and §13 |
| 2026-11-11 | REQ-003 / V-009 | Owner ran the MCP Inspector tool listing and supplied output showing both Milestone 2 tools and their input schemas. | Owner-provided `npm run inspect` output |
| 2026-11-11 | REQ-004 / V-010–V-011 | Owner reran Flutter discovery after the loading-name fix; output showed `propose`, `alter`, only `passes` in the related-test list, a recorded five-result baseline, and PASS. Inspector listed all three Milestone 3 tools. | Owner-provided Flutter verification and `npm run inspect` output; `npm test` → 21 passed, 0 failed |
| 2026-11-12 | REQ-005 / V-012 | Owner ran the MCP Inspector and supplied output listing `get_applicable_standards` with required `identifier` and `tags` inputs. Milestone 4 verification is complete. | Owner-provided `npm run inspect` output; `npm test` → 25 passed, 0 failed |
| 2026-11-12 | REQ-006 / V-013 | Owner ran the MCP Inspector and supplied output listing `submit_coverage_report` with its required report inputs and nested schemas. Milestone 5 verification is complete. | Owner-provided `npm run inspect` output; `npm test` → 33 passed, 0 failed |
| 2026-11-13 | REQ-007 / V-005 | Owner ran the 38-test suite and Inspector; both plan tools were listed. | Owner-provided `npm test` and `npm run inspect` output |
| 2026-11-16 | REQ-008 / V-014 | Owner ran the 46-test suite, Flutter cycle demo, and Inspector; all passed and cycle tools were listed. | Owner-provided results recorded in V-014 |
| 2026-11-17 | REQ-003–REQ-008 | Reconciled guide v0.16, AGENTS, catalog metadata, plan shape, runner locations, and approval-time snapshots before Milestone 8. | `npm run typecheck` passed; 22 in-process compiled checks passed; normal `npm test` blocked by `spawn EPERM` before test execution. No Milestone 8 code started |
| 2026-11-18 | REQ-009 | Added human-confirmed amendment proposals, separate approval, suspended-cycle repair handling, and Full-adapter demonstration script. | Typecheck passed; `npm test` 56 passed before the latest case; eight focused amendment checks passed; full demonstration blocked by Flutter `spawn EPERM` in this sandbox |
| 2026-11-10 | REQ-001–REQ-011 | Read guide and skill instructions; confirmed the repository currently has no implementation files; recorded v1 requirements, gates, risks, and deferred work. | `guide.md` §§1–13; `rg --files` output contained only `guide.md` |
| 2026-11-10 | REQ-001 | Added the minimal TypeScript stdio server with `ping` plus npm start/Inspector scripts. Dependency install and Inspector verification were attempted but blocked by npm cache-only registry access. | `package.json`, `src/index.ts`; `npm run inspect` → `ENOTCACHED` |
| 2026-11-10 | REQ-001, REQ-002 | User confirmed Milestone 0 commands passed. Added Dart/Flutter command construction, JSON event parsing, setup/assertion/timeout classification, widget failure warnings, Generic exit-code mode, no-shell process execution with a fixed 5-minute timeout, and seven focused tests. | User confirmation; `src/testRunner/`; `npm test` → 7 passed, 0 failed |
| 2026-11-11 | REQ-002 / Q-M1-001–003 | Read `AGENTS.md`, reran local tests (7 passed), confirmed Dart/Flutter CLIs are absent, and recorded the tool-placement conflict and dependency approval requirement. | `AGENTS.md`; `guide.md` §§8.1–8.2; `npm test`; CLI lookup results |
| 2026-11-11 | REQ-002 / Q-M1-001–003 | Honored owner decision to defer MCP registration to Milestone 3; aligned guide and AGENTS milestone maps. Confirmed Dart 3.13.7; Flutter startup cannot access the cache lock file under workspace permissions; documented `cross-spawn`'s Windows batch-launch purpose for owner review. | Owner reply; `guide.md`; `AGENTS.md`; CLI output; `src/testRunner/process.ts` |
| 2026-11-11 | REQ-002 / Q-M1-002–003 | Recorded owner's approval to retain `cross-spawn`; updated guide decision log. Retried Flutter after reported ACL update; sandbox still prevents access to the SDK cache lock path outside workspace roots. | Owner reply; `guide.md` §13; Flutter output; workspace-write boundary |
