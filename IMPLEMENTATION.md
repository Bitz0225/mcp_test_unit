# IMPLEMENTATION.md: refactor guidance

The short, practical companion to `guide.md`. `guide.md` says **what** the server must do. This file says **how the code is organised, what is wrong with it today, and the order in which to fix it** without changing behaviour. Hard rules live in `AGENTS.md`. If anything here conflicts with `AGENTS.md` or `guide.md`, they win, and the conflict goes to the owner.

Baseline, 2026-11-21 (macOS, Node 26.13.1): `npm run typecheck` passes, and `npm test` reports **68 passed, 0 failed**. Every refactor step must end with the same result.

---

## 1. Where things stand

| Milestone | State |
|---|---|
| 0–7 | Verified (see checklist) |
| 8 `amend_plan` / repair | Signed off 2026-11-21 |
| 9 cleanup on `done` | Signed off 2026-11-21 |
| 10 guidance prompt | Signed off 2026-11-23 on owner waiver (walkthrough reached 19 of 22 behaviors; findings in the checklist) |

The table above was updated 2026-11-23. Section 2 reflects the current code; sections 3–7 retain the earlier refactor's findings, decisions, and evidence.

## 2. Current layout

```
src/index.ts              registers 17 tools; projectRoot = process.cwd()
src/tools/*.ts            one file per tool (MCP wrapper)
src/tools/respond.ts      shared MCP replies, errors, and input_required handling
src/sessionStore.ts       session file: create / load / save (atomic) / delete, summary, naming
src/sessionSchema.ts      strict session state and snapshot schemas, domain types
src/discovery.ts          find_related_tests, configure_session, baseline run
src/standardsCatalog.ts   loads standards-catalog.json, tag filter
src/coverageReport.ts     §9.3 validation
src/plan.ts               draft plan compilation, validation, initial approval
src/amendPlan.ts          amendment validation + proposal (elicited confirmation)
src/cycle/*.ts            one logic module per cycle tool; shared.ts owns common checks
src/testProtection.ts     snapshots, addition-only, reference comparison, safe test paths
src/humanDecision.ts      MCP elicitation (approve/reject, confirm)
src/sessionCleanup.ts     final summary + delete own session file
src/cancelSession.ts      human-confirmed cancellation of one session file
src/testRunner/*          process spawn (cross-spawn), Dart JSON parse, adapter, widget marking
src/paths.ts              path normalization, containment, test and snapshot identity
src/targetSource.ts       contained target-source reads for hashing and signatures
src/dartSignatures.ts     Dart signature extraction
src/testData.ts           boundary ideas from test-data-boundaries.json
src/mockingConventions.ts mocking conventions from manifest and saved test snapshots
test/*.test.ts            node:test suites, run through tsx and type-checked
scripts/                  Flutter demos and verification scripts
../flutter-adapter/       external sibling fixture used by the scripts
```

## 3. Historical findings (before the 2026-11-21 refactor)

These findings motivated the completed work in section 5; they are not an outstanding task list.

1. **Session state is untyped.** In `stateSchema` (`src/sessionStore.ts:16`), `state` is `.passthrough()` and `behaviors` is `record<unknown>`. Every other module reads its fields with casts, 56 `session.state.X as …` casts across 9 files, worst in `cycle.ts`, `tools/approvePlan.ts` and `amendPlan.ts`. Fields with no schema: `plan`, `behaviors[]` shape, `tags`, `coverageReport`, `relatedTests`, `baseline`, `reference`, `postRedSnapshots`, `latestImpacts`, `amendment`, `suspendedCycles`, `repairEvidence`, `changedTestDiffs`, `writtenThisCycle`, `sourceHash`.
2. **The plan is stored twice.** `state.plan` and `state.behaviors` are the same list; `behaviors` only adds `status`. `tools/approvePlan.ts` keeps them in sync by hand, and `amendPlan.ts` reads `plan` while `cycle.ts` reads `behaviors`.
3. **Logic lives in a tool wrapper.** `tools/approvePlan.ts` (133 lines) does validation, snapshotting, ID assignment, suspend/resume setup and completion. All other tool files are thin wrappers.
4. **The same helper is written many times:**
   - path key (`/` + lowercase): `testProtection.fileKey`, a second `fileKey` at `coverageReport.ts:28`, and inline copies in `plan.ts`;
   - "child is inside parent": `sessionStore.getSessionsDirectory`, `cycle.sourceHash`, `discovery.inside`, `testProtection.within`, `testRunner/adapter.checkedTestPath`;
   - "normalized relative path inside the test dir": `plan.validateEditedPlan`, `amendPlan.validateAmendment`, `testProtection.checkedTestFile`;
   - identifier regex `/^[a-z0-9_]+$/`: in 8 files (`sessionStore`, `discovery`, `coverageReport`, `plan`, `cycle`, `amendPlan`, `tools/approvePlan`, `tools/getApplicableStandards`); `get_status` uses a looser `min(1)`;
   - phase-error text: `cycle.phaseError`, `discovery.phaseError`, inline in `amendPlan` and `tools/approvePlan`;
   - error responses: `tools/cycleError.ts`, `tools/discoveryError.ts`, inline in `tools/approvePlan.ts` and `tools/getStatus.ts`;
   - "Reduced guarantees" note: about 7 different wordings;
   - `{ content: [{ type: 'text', text: JSON.stringify(x) }] }` in every tool.
5. **Lines are dense.** Lines run up to about 390 characters, there are nested ternaries (`summarize()` in `sessionStore.ts:137`), and several `if/else` chains sit on single lines in `cycle.ts`. This makes the code hard to review, which matters most in test-protection logic.
6. **The checklist is stale.** REQ-007 cites `humanConfirmed`, which v0.18 replaced with elicitation. V-003 says cleanup is unimplemented. Test counts are old (59 recorded, 68 now).

The test suite is good and it is the safety net for the refactor. Keep it.

## 4. Target shape

Keep the same modules, tool boundaries and behaviour. Remove the duplication and add types.

| New / changed | Holds | Replaces |
|---|---|---|
| `src/paths.ts` ✅ | `fileKey` (invalid `file:` text falls back to plain text), `testIdentity`, `within(parent, child)` (case-sensitive on POSIX; callers that ignore case lowercase both sides), `isNormalizedPathUnder(path, dir)` (text-only) | the 5 + 3 copies in §3.4; `testProtection.checkedTestFile` keeps its own stricter, filesystem-based check |
| `src/sessionStore.ts` additions ✅ | `identifierSchema`, `phaseError(session, tool, allowed)`, `reducedNote(session, text)`, `CYCLE_NOTE` / `NAMES_NOTE` / `EXIT_CODE_NOTE` | 8 identifier regexes, 8 phase messages, inline note checks. These live here, not in `tools/`, because domain modules use them |
| `src/sessionSchema.ts` ✅ | one **strict** Zod schema for `state` (every field in §3.1), with `SessionState`, `Configuration`, `PlanBehavior`, `Behavior`, `ReferenceImpact`, `SuspendedCycle`, `PendingAmendment` and `Snapshots` inferred from it. Test-result schemas are checked against `testRunner/types.ts` with `satisfies` | `passthrough`, all 56 `session.state.X as` casts, local `Configuration`/`Behavior`/`PendingAmendment`/`ReferenceImpact` types, plan/report schemas in `plan.ts` |
| `src/sessionStore.ts` (kept in place) ✅ | validates `state` before every save; `nextStep` as a lookup table keyed by phase | nested ternary. A flat file instead of `src/session/`, matching the existing flat layout |
| `src/tools/respond.ts` ✅ | `reply(body, isError?)`, `replyError(root, identifier, error, note?)`, `handle(root, identifier, work, note?)` | `cycleError`, `discoveryError`, the inline wrappers in every tool |
| `src/plan.ts` ✅ | `askPlanDecision` (phase check, approval view, elicitation), `decidePlan` (initial approval), `withId` | logic in `tools/approvePlan.ts` |
| `src/amendPlan.ts` ✅ | `decideAmendment` (ID assignment, snapshots, repair evidence, suspend) | logic in `tools/approvePlan.ts` |
| `src/cycle/` ✅ | `start.ts`, `write.ts`, `run.ts` (cycle-phase `run_tests`), `red.ts`, `green.ts`, `refactor.ts`, and `shared.ts` (helpers: snapshots, file findings, runner calls, response shape) | `cycle.ts` (315 lines) |
| `state.behaviors` ✅ + `state.draftPlan` | `behaviors` is the single approved list, with `status`. `draftPlan` holds only the unapproved draft and is emptied on approval | `state.plan`, which duplicated `behaviors` after approval |
| `test/*.ts` ✅ | the same tests, type-checked under `strict` (`tsconfig` includes `test/`, with `allowImportingTsExtensions`). `test/helpers.ts` holds the elicitation stubs, `registeredTool` (one documented cast to the SDK's private tool registry) and `view` (a loose view of union results) | `test/*.js`, `test/humanCtx.js`, direct `_registeredTools` access |
| `scripts/` | all demos and verification scripts; `fixtures/` keeps only fixture projects | split layout |

Tool modules then all look like this:

```ts
server.registerTool('verify_red', { description, inputSchema }, async (input) =>
  run(root, input.identifier, () => verifyRed(root, input)));   // run = try ok / catch fail
```

Style rules: target 120-character lines; no nested ternaries; one statement per line in protection and verification code. No formatter is added, because a new dependency needs owner approval.

**Session-file compatibility:** a strict schema and dropping `plan` make older session files invalid. That is allowed (`AGENTS.md` §5.2: an invalid file means start a new session). Say so in the report.

## 5. Refactor order

Each step is one reviewable change. After each step: `npm run typecheck`, then `npm test` with 68 or more passing and 0 failing. Report, then wait for the owner.

1. ✅ **`paths.ts` + `respond.ts`.** Done 2026-11-21: 68/68 tests pass, typecheck is clean, and a two-axis review was run.
   - Owner-accepted change: the fallback `nextStep` for discovery tools now reads "…and retry." like the other tools.
   - Note wordings that are specific to one place stay inline, because merging them would change response text.
   - Long lines inside pre-existing logic are wrapped in step 2.
2. ✅ **Typed state schema.** Done 2026-11-21: 69/69 tests pass (1 new test covers refusal on load and on save), and typecheck is clean, including `--noUnusedLocals`. No field the code writes was rejected.
   - Fixed 3 test fixtures that built impossible states: a reference run with missing fields, and a `modify` behavior with a `requirement` source and no reason.
   - Long-line wrapping (211 lines) is deferred; see the open question in the step 2 report.
   - Audit follow-ups:
     - `supportedFramework()` in `testRunner/adapter.ts` replaces the last framework casts.
     - Both approval paths use `withId`.
     - The top-level session-file schema is strict.
     - The damaged-file error now says "Start a new session and delete this one" (AGENTS.md §5.2).
     - Accepted cosmetic change: `amend_plan` behaviors are listed in the JSON with their keys in schema order.
3. ✅ **Drop `state.plan`.** Done 2026-11-21: 69/69 tests pass and typecheck is clean.
   - `behaviors` is the only approved list.
   - The draft moved to `draftPlan`. Putting drafts straight into `behaviors` would have changed `get_status` output during approval.
   - The amendment approval view still lists approved behaviors without `status`, as before.
   - Updated the test fixtures and both Flutter demo scripts, which wrote `state.plan`. The demos are syntax-checked only; the owner needs to rerun them.
4. ✅ **Thin `approve_plan`.** Done 2026-11-21: 69/69 tests pass and typecheck is clean. The tool is now 22 lines: it asks, dispatches, and replies.
   - Correction bodies are still flagged `isError` because they carry an `error` key.
   - Imports run one way only (`amendPlan` imports from `plan`), so there's no cycle.
5. ✅ **Split `cycle.ts`.** Done 2026-11-21: 69/69 tests pass and typecheck is clean. It was 315 lines, so the split condition was met.
   - Functions moved unchanged into one module per tool. Only the imports changed, in the tools, the tests and both Flutter demos.
   - ✅ 2026-11-22: the impact check and the blocked-response fields shared by `green.ts` and `refactor.ts` now live in `impactCheck` and `notAdvanced` in `cycle/shared.ts`.
6. ✅ **Tests to TS, demos to `scripts/`.** Done 2026-11-21: 69/69 tests pass, and `tsc --noEmit --noUnusedLocals` is clean over `src` and `test`. `package.json` needed no change, because Node's test runner finds `*.test.ts` itself.
   - In `src`, the domain functions' `Promise<object>` return types are now inferred, so tests and tools see real result types.
   - Test fixtures now build complete, typed values (for example, full `TestRunResult`s in `testProtection.test.ts`).
   - The one deliberately invalid fixture carries a comment.
   - The demos moved to `scripts/flutter-cycle-demo.js` and `scripts/flutter-amendment-demo.js`, with their fixture path updated. They are syntax-checked only.
   - Final two-axis audit, 2026-11-21. Standards: no hard violations. Spec: one defect, fixed: the amendment demo still imported the deleted `test/humanCtx.js`.
   - Owner-approved smell fixes:
     - `snapshotKey()` in `paths.ts` replaces 10 copies of the case-insensitive key lookup.
     - `widgetWarnings()` in `testRunner/widgets.ts` owns the widget-warning marker.
     - The `config()` and `behaviors()` pass-through helpers are gone.
     - `targetResult()` returns `TestCaseResult`.
     - Unexplained non-null assertions became guards or direct values: `confirmedCommand()` in `discovery.ts`, the bound-snapshot guard in `write.ts`, and the resume logic in `refactor.ts`.
   - Both demos load. Running them needs the fixture's `.dart_tool`, created by `flutter pub get` with the owner's SDK version.
7. **Owner reruns** in PowerShell: `node --import tsx scripts/flutter-cycle-demo.js` and `scripts/flutter-amendment-demo.js`, plus `npm run inspect`. This closes the evidence for Milestones 8 and 9.
   - ✅ Run 2026-11-21 on macOS with Flutter 3.50.1 and Dart 3.14.0. Both demos print PASS, and so do `verify-flutter-adapter.mjs` and `verify-discovery.mjs`. `npm run inspect` lists all 16 tools, and `npm run call` returns `pong`.
   - `flutter-adapter/pubspec.lock` (now a sibling project) was updated for 3.50: `test_api` 0.7.12 → 0.7.14, plus `listen` 1.0.1.
   - Fixed a bug that existed before the refactor and shows up only on macOS: `runDartTests` now resolves the project root with `realpath` before making runner locations relative. Before, a symlinked root (`/var` → `/private/var`) produced `../../…` paths that never matched the bound test file.

Do not touch during the refactor:
- tool names, input schemas or response fields;
- validation rules and finding messages, beyond unifying identical wording;
- `standards-catalog.json`;
- runner command construction;
- elicitation flow;
- anything in `AGENTS.md` §4.

## 6. After the refactor

1. ✅ Owner sign-off for Milestones 8 and 9 (2026-11-21); checklist rows from §3.6 updated.
   - ✅ Deferred spec fix done 2026-11-22: `replyError` defaults to `EXIT_CODE_NOTE`, so every tool error in a Generic session carries the reduced-guarantees note (AGENTS.md §5.3). Plan and approval errors use `NAMES_NOTE`, and the `approve_plan` correction bodies now carry the note too. `test/genericNotes.test.ts` covers all five tools.
2. **Milestone 10:** one MCP prompt (`server.registerPrompt`) built from guide §5.1, §5.2 and §10. It gives the workflow order, the next steps and the boundaries, and contains no catalog content. Verify it with a fresh-session walkthrough.
   - ✅ Built in `src/guidancePrompt.ts` (`unit_test_workflow`) and merged in PR #1.
   - ✅ Walkthrough run 2026-11-23; signed off on owner waiver (checklist V-006, findings W-1 to W-7).
3. ✅ Removed `ping` and the `npm run call` script (2026-11-23).
4. Stop: Milestone 11 and §11 are backlog.

## 7. Optional cleanup (2026-11-22)

- ✅ Removed the duplicated impact block in `green.ts` and `refactor.ts` (see step 5).
- ✅ Regression test for the symlinked-root `realpath` fix in `test/testRunner.test.ts`. It uses a fake `dart` on `PATH` and a junction, and fails without the fix.
- ✅ Test that the `approve_plan` correction bodies carry the Generic note, on both the initial-plan and the amendment path (`test/genericNotes.test.ts`).
- Skipped by owner decision: wrapping the 211 lines over 120 characters.

## 8. Architecture cleanup (2026-11-27)

- Removed the duplicate agent instruction file at the owner's request; `AGENTS.md` is the instruction source.
- Green and Refactor share whole-suite target, completion, and Generic exit-code checks in `src/cycle/shared.ts`. Each tool retains its own execution and phase transitions.
- Extended the existing cycle tests to check blocking behavior in both phases: Generic suite failure, and Full-mode failure, missing target, or incomplete runner output despite a passing narrowed test.
- Kept the separate adapter, session store, catalog, test-protection, target-source, and completion modules: their checks are used by multiple callers. Approval snapshot policies remain distinct for initial plans and amendments.
- Verification on Windows: `npm test` passed 117/117 with no skips; `npm run typecheck` and `git diff --check` passed. Full-adapter cycle checks used the existing fake Dart runner; the external Flutter walkthrough scripts were not rerun.
