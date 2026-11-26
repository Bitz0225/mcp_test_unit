# Unit Test Helper MCP Server: Blueprint & Agent Manual

> **Status:** Draft v0.21, implementation phase
> **Audience:** AI agents (and humans) building or extending this server
> **Rule of this document:** it describes *what* and *why*. It deliberately contains no implementation code. Open choices are listed in [§13](#13-open-questions--decision-log); deferred work is in [§11](#11-backlog-out-of-scope-for-v1).

---

## 1. Rules for the AI Agent Working on This Project

Read this section first.

1. **Read this document fully before changing anything.**
2. **Stay inside scope.** If a task seems to need something listed under [§9.2](#92-what-the-mcp-server-is-not-responsible-for-global-non-goals) or [§11](#11-backlog-out-of-scope-for-v1), stop and ask.
3. **Respect the implementation order ([§8](#8-implementation-guidance)).** Do not build a later milestone while an earlier one is incomplete.
4. **One tool, one job.** Do not merge tools or widen a tool's responsibility without explicit approval.
5. **Never loosen a boundary to make something easier.** Propose a change instead.
6. **Prefer asking over assuming.** If a requirement is ambiguous, list the options and ask.
7. **Keep this document current.** When a decision changes, update the relevant section and log it in [§13](#13-open-questions--decision-log).
8. **Show evidence.** Claims about completion must be backed by an actual demonstration, not a statement.
9. **Do not silently resolve open questions.** Anything listed under "Open questions" in [§13](#open-questions) needs the owner's decision before it is built.
10. **Before starting a milestone, read every section linked from it in [§8.2](#82-milestones).** Each milestone lists its specification, constraints, and background information.

---

## 2. Purpose

This MCP server guides an AI assistant through a **disciplined, test-first workflow** for unit testing one task or feature.

It exists because an AI assistant left alone tends to:

- write tests that simply mirror the implementation (so bugs get baked in),
- skip edge cases and error paths,
- claim "the test fails" or "all tests pass" without running anything,
- duplicate or contradict tests that already exist,
- quietly edit existing tests to make a change "pass".

The server addresses this by acting as a **referee and context provider**, not as a thinker. The AI assistant does the reasoning and writes the tests; the server supplies facts and standards, enforces structure, verifies claims, protects existing tests, and tracks progress.

### What the server does (in one sentence)

Given the requirements of a task, it helps the AI find existing tests, shows the AI the standard test cases that apply, verifies the AI's coverage report against real data, gets human approval of the resulting plan, and then drives a Red → Green → Refactor loop with verified results at every step, while keeping existing tests protected unless the change intentionally alters them.

### Who benefits

- **The developer**, who gets a reviewable plan before any test file is written.
- **The AI assistant**, which gets a clear, ordered set of steps, a checklist of standards, and immediate feedback.
- **The codebase**, which ends up with tests derived from requirements rather than from the implementation.

### First supported stack

The first fully supported test framework is **Dart with Flutter** ([§5.6](#56-dart-and-flutter-adapter)). Other stacks run in a reduced-guarantee Generic mode ([§5.4](#54-language-framework-and-test-command)).

### Scope: unit tests only

This server handles **unit tests only**. Widget tests, integration tests, and end-to-end tests are out of scope by design; if they are ever automated, that would be a different server's job.

---

## 3. Design Principles

1. **The server verifies; the AI judges.** Semantic judgments ("is this covered?", "does this standard apply?") belong to the AI. The server checks that each judgment is complete, consistent, and backed by real data.
2. **Plan before write.** No test file is created until a plan has been proposed, validated, and approved by a human.
3. **One behavior per cycle.** Each Red → Green → Refactor loop targets exactly one planned behavior.
4. **Never trust claims, check results.** "Test fails" and "tests pass" are only accepted from actual test runs.
5. **Fail loudly and helpfully.** Every rejection tells the AI exactly what is wrong and what to do next.
6. **Small, single-purpose tools.** Each tool does one job and has an explicit boundary.
7. **Human stays in the loop.** Approval cannot be skipped or auto-approved by the AI: the human decision is collected by the server itself through MCP elicitation, never relayed as a flag by the AI ([§6.7](#67-approve_plan)). The server guards against honest mistakes by the AI, not against an AI that deliberately edits files it can reach ([§9.4](#94-safety-restrictions)).
8. **Protect what exists.** Existing tests change only through a declared, justified, human-approved path.
9. **The standards live on the server and are read-only.** The AI receives a tag-filtered view and can never change them.
10. **Degrade openly.** When the server cannot give its full guarantees (for example an unsupported framework), every response says so.

---

## 4. Glossary

| Term | Meaning |
|---|---|
| **Session** | The container for one task/feature. Holds requirements, the target, configuration, state, and plan. Saved as a single JSON file while active, with a readable summary at the top. |
| **Unit test** | A test of one function or class in isolation, without UI rendering or external systems. The only kind of test this server handles. |
| **Test sessions folder** | The `test_sessions/` folder in the client's project. Holds the session files ([§5.3](#53-sessions-and-persistence)). |
| **Target** | The single source file the session is about, given as a path relative to the project root. In v1 a session has exactly one target. |
| **Phase** | The current stage of a session (see [§5.2](#52-phases-and-what-is-allowed-in-each)). Tools are only allowed in certain phases. |
| **Behavior** | One planned unit of testable work. Kinds: **add** (new test), **modify** (change an existing test because the requirement changed it), **repair** (fix an existing test that the implementation broke by intended design, discovered late). |
| **Standard case** | An entry in the server's catalog: a generic kind of test that should exist for certain kinds of code (e.g. "empty collection"). |
| **Applicability tags** | Labels the AI gives to describe the target code (e.g. numeric input, collection input, async, touches external I/O). Used to filter the catalog. |
| **Coverage report** | The AI's submission: each applicable standard marked *covered*, *missing*, or *not applicable*, plus requirement-derived tests and, in `alter` mode, an impact assessment. |
| **Gap** | A standard the AI marked *missing*. Gaps become proposed add behaviors. |
| **Impact assessment** | In `alter` mode, the AI's classification of every related existing test as *unaffected* or *needs modification*, with a reason tied to the requirement. |
| **Mode** | `new` (no related tests exist) or `alter` (related tests exist). |
| **Baseline** | A recorded run of the whole suite (everything the base command runs) *before* any change, showing what passed and what already failed. |
| **Snapshot** | A saved copy of a test file's content at a defined moment, used to detect what changed later ([§5.5](#55-handling-existing-tests-that-the-change-affects)). |
| **Bound test file** | The one test file fixed in the plan for a behavior. It is the only file `write_test_file` may write for that behavior. |
| **Reference** | The per-test results that the whole-suite comparison uses: the baseline, updated at the end of each finished cycle. |
| **Impacted test** | An existing test that passed in the reference and now fails, is skipped, or is missing. |
| **Locked tests** | Tests written or modified in Red during the current cycle. They must not change during Green or Refactor. |
| **Protected tests** | Existing related tests declared unaffected, and the bound files of finished cycles. They must not change unless an approved behavior says so. |
| **Valid Red** | A test that fails *because the behavior is not implemented*, not because of a broken test setup. |
| **Guard test** | A planned test that protects a rule correct code always meets, so it cannot fail first. Declared with a reason in the coverage report and approved by the human with the plan; its Red must pass instead of fail. Full adapter only. |
| **Framework adapter** | The part of the server that knows how to list tests, run them, read results, classify failures, and run a single test for one specific test framework. |
| **Test command** | The terminal command that runs the project's tests, the same one a developer would type. |

---

## 5. Workflow Overview

### 5.1 End-to-end flow

```
┌────────────────────┐
│   create_session   │  task + requirements + the target
└─────────┬──────────┘
          ▼
┌────────────────────┐
│ find_related_tests │  scan project, INFER language / framework / test command,
│                    │  list existing tests, set mode (new / alter), save snapshots
└─────────┬──────────┘
          │      unresolved or ambiguous? ──► AI asks the human ──► configure_session
          ▼
┌────────────────────┐
│ run_tests          │  BASELINE: record how the whole suite behaves
│ (baseline only)    │  before any change
└─────────┬──────────┘
          ▼
┌──────────────────────────┐
│ get_applicable_standards │  AI reports tags ─► server returns the tag-filtered
│                          │  checklist (read-only view of the catalog)
└─────────┬────────────────┘
          ▼
┌──────────────────────────┐
│ submit_coverage_report   │  AI DECIDES: each standard covered / missing / not
│                          │  applicable, + requirement tests, + impact assessment
└─────────┬────────────────┘  server VERIFIES consistency
          │  rejected? ──► AI fixes and resubmits
          ▼
┌──────────────────────────┐
│ suggest_additional_tests │  server compiles the accepted report into a draft plan
└─────────┬────────────────┘  (add / modify behaviors, each with its source)
          ▼
┌────────────────────┐
│    approve_plan    │  HUMAN reviews tags, evidence, waivers, impact, behaviors.
└─────────┬──────────┘  Plan is locked.
          ▼
   ┌──────────────────── TDD LOOP (per behavior) ─────────────────────┐
   │                                                                   │
   │  start_cycle ─► RED:   write_test_file ─► run_tests ─► verify_red │
   │                   │    (new test must fail for the right reason;  │
   │                   │     modified test must fail on the OLD code;  │
   │                   │     target source file must stay untouched)   │
   │                   ▼                                               │
   │               GREEN:  AI implements ─► run_tests ─► verify_green  │
   │                   │    (target passes, locked tests untouched;    │
   │                   │     whole-suite check finds broken existing   │
   │                   │     tests, handled through amend_plan, §5.5)  │
   │                   ▼                                               │
   │               REFACTOR: AI cleans up ─► run_tests ─► verify_refactor
   │                   │    (no new in-scope failures vs. reference)   │
   │                   ▼                                               │
   │              behavior done ─► next behavior                       │
   └───────────────────────────────────────────────────────────────────┘
          ▼
   all behaviors done ─► final summary returned ─► session file deleted

   At any time:  get_status (where am I?)  ·  amend_plan (something new was discovered)
```

### 5.2 Phases and what is allowed in each

Transitions between planning phases (`discover`, `propose`, `approval`) happen automatically when their exit condition is met, and the response says so. The tools `verify_red`, `verify_green`, and `verify_refactor` drive the cycle phases, each in its own phase.

| Phase | Entered when | Allowed tools | Exit condition |
|---|---|---|---|
| `discover` | Session created | `find_related_tests`, `configure_session`, `run_tests` (baseline only), `get_status` | Configuration resolved, related tests scanned, snapshots saved, whole-suite baseline recorded |
| `propose` | Discovery complete | `get_applicable_standards`, `submit_coverage_report`, `suggest_additional_tests`, `get_status` | Coverage report accepted and draft plan compiled |
| `approval` | Draft plan compiled, or a human-confirmed plan amendment was submitted | `approve_plan`, `get_status` | Human approves or rejects (a rejection may carry a comment); an initial rejection returns to `propose`; an amendment rejection resumes the paused phase |
| `ready` | Plan approved, or a cycle just finished | `start_cycle`, `amend_plan`, `get_status` | A cycle starts, or no pending behaviors remain |
| `red` | Cycle started (add / modify) | `write_test_file`, `run_tests`, `verify_red`, `amend_plan`, `get_status` | Valid Red confirmed and the target source file untouched |
| `green` | Valid Red confirmed, or a repair behavior started | `run_tests`, `verify_green`, `amend_plan`, `get_status` (+ `write_test_file` for a repair behavior's own test only) | Target test passes, locked tests unchanged, and the whole-suite check finds no impacted tests |
| `refactor` | Green confirmed | `run_tests`, `verify_refactor`, `amend_plan`, `get_status` | No new in-scope failures against the reference (out-of-scope warnings excepted), locked and protected tests unchanged |
| `done` | No pending behaviors remain | none: `done` is the state of the final response only, because the session file is deleted in the same call ([§5.3](#53-sessions-and-persistence)). `get_status` on a finished session answers "session finished or never created". | n/a |

Calling a tool outside its allowed phase must be rejected with a message stating the current phase and what is allowed next.

**Amendments mid-cycle:** `amend_plan`, once the human confirms the proposal through elicitation, puts the session in `approval` without changing its locked plan. Rejection or approval without a repair restores the prior phase. Approval with repairs suspends the active Green or Refactor behavior, runs approved repairs first, then resumes its prior phase for fresh verification.

### 5.3 Sessions and persistence

- **One session per task/feature, with exactly one target in v1.** One requirement set, one plan, one human approval. Multi-target sessions are on the backlog ([§11](#multi-target-sessions)).
- **Where sessions live (decided):** in a `test_sessions/` folder at the root of the client's project. Each session is one file named `<target_name>_test.json` (naming rules below).
- **Written after every state change.** The file is one JSON file whose first section is a readable summary, so the user can open it and see the current state at a glance.
- **Cleanup:** when a session reaches `done`, the final summary is returned once and the session file is deleted. The server only ever deletes its own session files, never tests or source code.
- **v1 assumption: sessions run uninterrupted.** If a session is interrupted, its files simply remain in the client's local directory. The user can inspect them and judge the state themselves, and the AI can continue an existing session by using its identifier (every tool takes one). The server does not check whether the code has changed since; the user judges that. There is no listing, stale-detection, expiry, or cleanup tooling in v1 ([§11](#session-recovery-and-lifecycle)).

**Layout:**

```
test_sessions/
  cart_discount_test.json   the session file: everything about the session, snapshots included
```

**Naming and storage rules:**

| Rule | Detail | Status |
|---|---|---|
| Target name | **Always derived from the target's relative path**: the leading source folder (`lib/` for Dart and Flutter) and the file extension are removed, path separators become underscores, and the result is lowercase snake_case. For example `lib/cart/discount.dart` gives `cart_discount_test.json`, and `lib/billing/discount.dart` gives `billing_discount_test.json`. Characters not allowed in file names are replaced. A person can go from the target to its session file by this rule, and from the session file to the target through the target path stored in its `summary`. | Decided |
| Name clash between different paths | If two distinct target paths normalize to the same identifier, `create_session` refuses and names both paths. It does not add a numeric suffix. | Decided |
| Same-target collision | If a session for the *same* target already exists (for example an interrupted one), `create_session` refuses. The message tells the user and the AI to inspect the old session and continue it, or delete it and start again, and it includes the existing session's identifier and phase. | Decided |
| Snapshot storage | Snapshots are stored **inside the session file**, in their own section. There is no separate snapshot folder. | Decided |
| File format | One JSON file per session (see below). | Decided |
| Session identifier | The session file's name without its extension (for example `cart_discount_test`). The file on disk is always the identifier plus `.json` (`cart_discount_test.json`). Because the name always comes from the target path, the identifier is predictable, and an existing session can be continued by using it. | Decided |

**File format (decided).** One JSON file per session, ordered so that the part a person wants to read comes first:
1. `summary`: the target's full relative path, the related test files, phase, configuration status, each behavior's status, and the next step. Regenerated on every write, so it cannot drift from the state.
2. `state`: requirements, target, configuration, tags, coverage report, plan, behaviors, and baseline results.
3. `snapshots`: saved copies of test files, stored exactly as read (including line endings).

Rules for the file:
- The server reads back `state` and `snapshots` only. `summary` is regenerated on every write.
- **Integrity:** the session file is trusted; there is no signing or checksum. A file that is damaged or fails schema validation is refused with a message that names the file and tells the user to start a new session and delete the old one. Hand edits are not supported, and an edit that still validates is not detected ([§9.4](#94-safety-restrictions)).
- Writes go to a temporary file that then replaces the session file, so a half-written file is never left behind.
- Snapshots are compared with line endings normalized, so a line-ending conversion by version control on Windows does not cause false changes.
- Size is not a concern: a 300-line test file is about 10 KB, so a session stays small.

**Trade-offs of embedding snapshots:** test code inside the file appears with escaped newlines and quotes (which is why snapshots come last), and a damaged file loses the plan and the snapshots together. In exchange there is one file to write atomically and one file to delete.

| Alternative considered | Why not |
|---|---|
| Markdown summary + JSON block, with a snapshot folder | More to build (generated Markdown), two places to keep in sync, and recursive folder deletion |
| One Markdown file with the JSON block holding snapshots | Mixed format and more to build for a nicer preview |
| Markdown only, state read from headings and tables | Fragile to parse and easy to break by hand |
| YAML | Indentation and implicit typing (for example `no` read as false) make it fragile, and it needs an extra dependency |
| Two files (JSON state + generated Markdown report) | Adds a second item per session to the folder |

**Known inconveniences of this layout:**
- *Windows paths:* names are case-insensitive and path length is limited, so target names should be kept short and compared case-insensitively.
- *Naming overlap with Dart test files:* Dart tests conventionally end in `_test.dart` inside `test/`. The `.json` extension and the separate `test_sessions/` folder mean Dart's test runner never picks these files up, but the similar names can confuse a human reader.
- *Visibility:* the folder is visible at the project root and could be committed by accident. This is on hold ([§11](#session-recovery-and-lifecycle)).

### 5.4 Language, framework, and test command

The server should work on a client's project without being told its language or framework when that can be determined.

**What is resolved:** language, test framework, test directory, and the base test command.

**Where the information comes from, in order:**
1. **Hints in the task**: language or framework mentioned in the requirements, passed along by the AI at session creation.
2. **Project signals** found during `find_related_tests`: project manifest and configuration files, existing test files, their naming, and what they import.
3. **The human**: when 1 and 2 are not enough, the AI asks the user and records the answer through `configure_session`.

**Rule:** the server never guesses silently. The target ends up `resolved` (with the evidence shown), `ambiguous` (candidates listed), or `needs-input`.

**Test command policy:** there is one **base command**, fixed for the session and not changeable by the AI. It is inferred from the project (for Dart and Flutter projects this is almost always possible) or, when it cannot be inferred, given by the human. It is not stored between sessions in v1. When a run needs narrowing (one file, one test), the **server builds the narrowing arguments itself**. The AI never supplies a raw command.

**Framework adapters and support levels:**

| Level | When | What works | What is weaker |
|---|---|---|---|
| **Full** | An adapter exists for the detected framework | Test-name extraction, structured results, failure classification, single-test runs | nothing |
| **Generic** | No adapter exists | The base command (confirmed by the human through elicitation, showing the exact command) runs and pass/fail comes from its exit code; the AI supplies test names, which the server checks as text in saved related-test snapshots; snapshot + diff protection still works | No reliable failure classification (so Valid Red is a weaker check), no single-test runs, no structured results. Red requires a passing baseline (otherwise Red is blocked), and a failing suite then counts as a weaker, flagged Red. Green and Refactor mean the suite exits 0 |

Every response in a Generic session carries a clear "reduced guarantees" note.

**Generic file naming:** `configure_session` may record a literal filename suffix (for example `_test.ext` or `.spec.js`). Generic proposals name their test file explicitly. `write_test_file` may create a new file only inside the test directory and only matching that suffix. If no suffix is recorded, it may write only to test files found at discovery.

**v1 target:** the adapter design, one Full adapter for **Dart with Flutter** ([§5.6](#56-dart-and-flutter-adapter)), and the Generic fallback for everything else.

### 5.5 Handling existing tests that the change affects

Requirement changes (a patch to a feature, a changed rule) often make existing tests wrong. The existing tests pass before the change and may fail after the implementation. This must be handled deliberately, not by the AI quietly editing tests.

**Principle:** existing related tests are protected unless the change *intentionally* alters the behavior they describe. Intentional alteration must be declared, justified by a requirement, and approved by the human.

**What "green" means.** Green is scoped to the current behavior: the active behavior's test passes and locked tests are unchanged. Existing tests that the new code broke are found by a separate **impact check** inside `verify_green` (Path B below). Failures that were already present before the change never count, and "green" never requires them to be fixed.

**Path A: predicted impact (the normal path).**
In `alter` mode the coverage report must classify every related existing test as *unaffected* or *needs modification* (with a reason tied to the requirement). Each *needs modification* test becomes a **modify** behavior and goes through the normal cycle:
- **Red:** the AI updates the existing test so it expresses the *new* expected behavior. The test keeps its full name. Run against the current (old) implementation, it must fail (Valid Red), and the target source file must not have changed.
- **Green:** the AI implements; the updated test now passes.

**Path B: discovered impact (the safety net).**
`verify_green` and `verify_refactor` each run the whole suite themselves and compare it with the reference (below). An *impacted test* pauses advancement: Green is paused, not failed, and the server lists the tests. The AI must decide for each one:
- **Regression:** the implementation broke something it should not have. The AI fixes the implementation.
- **Obsolete by requirement:** the test encodes the old behavior that the task deliberately changes. The AI submits an `amend_plan` proposal naming the test, reason, and requirement; the human confirms it by elicitation, and a separate human decision through `approve_plan` locks it. A **repair** behavior starts only after a fresh run confirms the named, previously passing test still fails. Any completed per-test failure qualifies; a skipped, missing, or inconclusive test does not. The repair runs before the interrupted behavior resumes.

**Baseline:** a whole-suite run before any change. Tests that were already failing are recorded as pre-existing failures and are never blamed on the current cycle.

**Reference and comparison.** The reference is the baseline, **updated at the end of every finished cycle**, so tests added by earlier cycles are covered too. A test is identified by its project-relative file plus its full group-qualified name. Runner-reported file locations are percent-decoded, normalized for Windows separators and drive letters, and compared case-insensitively on Windows before matching.

| Reference | Now | Result |
|---|---|---|
| Passed | Fails, or its file fails to load | **Blocks**: impacted test |
| Passed | Skipped | **Blocks**: a skip can hide a break |
| Passed | Missing (deleted, renamed, or its file is not found) | **Blocks**: a rename counts as missing plus new |
| Failed | Still failing | Ignored, reported as pre-existing |
| Failed | Passes | Fine, reported |
| Skipped | Still skipped | Ignored |
| Not present | New test that fails | **Blocks**, unless it is the active behavior's own test |
| Widget test (out of scope) | Fails | Warning, never blocks |

Two more rules: a runner crash or timeout is *inconclusive*, which blocks and is never counted as a pass; and there are no automatic reruns in v1, so a flaky test can cause a false block. In Generic mode there are no per-test results, so this comparison is replaced by the suite's exit code ([§5.4](#54-language-framework-and-test-command)).

**Protection groups:**

| Group | What it contains | Rule |
|---|---|---|
| Locked tests | Tests written or modified in Red during the current cycle | Any change during Green or Refactor is flagged |
| Protected tests | Related existing tests declared unaffected, and the bound files of finished cycles | Any change is flagged unless an approved behavior covers it; for an add behavior's bound file only added lines are allowed |
| Approved-for-change tests | Tests named by an approved modify or repair behavior | May change only within that behavior's step |

**Out-of-scope tests (decided):** the base command runs the whole suite, which can include widget tests that this server does not manage. Failures in them are reported as **warnings**, never block verification, and are listed in the final summary. The adapter identifies them by matching failing tests against `testWidgets` declarations; when it cannot tell, the test is treated as a unit test (so it can block), which is the safe default.

**Change detection: snapshot + diff (v1).**
The server detects edits by comparing saved copies of test files with their current content.

- **Tracked files:** the related test files found at discovery, plus the bound test file of each behavior. The whole test directory is not tracked in v1.
- **Snapshots are taken** when related tests are discovered, when every approved bound file is approved (including new files at amendment approval), when a Valid Red is confirmed, and when a cycle finishes. A bound file that does not exist yet has its approval snapshot recorded as "absent", so its first write counts entirely as additions. An older approved session without snapshots for every bound file cannot start or continue a cycle; create a fresh session.
- **Add behaviors, during Red:** the **addition-only rule** applies to the bound file. Only added lines are acceptable; any modified or deleted line is flagged. This catches the AI quietly editing an existing test while appearing to add a new one. All other tracked files must be unchanged.
- **Modify and repair behaviors:** edits to the bound file are expected. The server cannot attribute modified lines to one specific test without parsing the file, so the diff is returned for information (it is not a further human gate, since the behavior was already approved). Changes in any other tracked file are flagged.
- **Green and Refactor:** any difference from the post-Red (or post-cycle) snapshot in tracked files is flagged, except a repair behavior's own bound file.
- **Approved repairs:** a paused behavior has status `suspended`. While repairs run, only other approved, pending impacted tests may remain failing; new or unapproved failures still block. Each finished repair updates the reference and its protected snapshot, and rebases the interrupted cycle's snapshot for that approved repair file. After all repairs, verification of the interrupted behavior runs again.
- **Red source guard:** `start_cycle` records a fingerprint (hash) of the target source file, and `verify_red` blocks if it changed: implementation belongs in Green. The server reads the target source file only to hash it and never writes it.
- Works in Generic mode as well, since it needs no parsing.

**v1 limitations:**
- Unrelated test files that are edited, and new test files created outside the server, are not caught by file comparison. A broken, skipped, or deleted test still shows up in the whole-suite comparison.
- Edits to shared helper or setup files outside the tracked test files are not detected.
- Within a file, modified lines cannot be matched to specific tests.
- The Red source guard watches only the target source file.
- There are no automatic reruns, so flaky tests can cause false blocks.

Test-level detection is on the backlog ([§11](#protection-and-catalog)).

### 5.6 Dart and Flutter adapter

The v1 Full adapter targets **Dart and Flutter** projects. The command-line options below were checked against current documentation while writing this draft, but they vary between Flutter versions. The adapter must be tested against the installed version and fail with a clear message if the output is not understood.

| Adapter duty | Dart / Flutter approach |
|---|---|
| **Detect** | The project manifest (`pubspec.yaml`): a dependency on the Flutter SDK means a Flutter project (`flutter test`); otherwise a pure Dart project (`dart test`). A `test/` folder and a test dependency (`flutter_test` or `test`) support the detection. |
| **Locate related tests** | Files ending in `_test.dart` under `test/`. They conventionally mirror the layout of `lib/`, so `lib/cart/discount.dart` pairs with `test/cart/discount_test.dart`. |
| **Extract test names** | Tests are declared with `test` and grouped with `group`; the full name is the group names plus the test name. Scanning the source can miss names built dynamically (loops, interpolated strings), so the **baseline run's structured results are used to cross-check** the actual names. Tests declared with `testWidgets` are ignored (out of scope). |
| **Run** | `flutter test` or `dart test`, with the JSON reporter for structured results (`--reporter json`; `flutter test` also accepts `--machine`). |
| **Narrow a run** | A file path argument, and `--plain-name` (substring) or `--name` (regular expression) to select one test. |
| **Classify failures** | From the structured events: a failure carrying an assertion or expectation message is an *assertion failure* (a Valid Red candidate); a test file that fails to load (compile error, bad import) is a *setup error*; a failure caused by a thrown runtime error (for example `UnimplementedError` or `StateError`) is a *runtime error*, and it is a Valid Red only when the exception originates in the target source file, otherwise it is a broken Red; timeouts are reported separately. |
| **Mocking conventions** | For the data helper `suggest_test_data` ([§6.17](#617-suggest_test_data)): detect which mocking package existing tests use. |

**Constraints and notes:**
- **Scope:** unit tests only (`test`, `group`). Widget tests (`testWidgets`), integration tests (the `integration_test/` folder), and end-to-end tests are out of scope by design and would belong to a different server. This server never plans, writes, or modifies them.
- **Out-of-scope tests still run (decided):** Flutter's runner executes every test in `test/`, widget tests included. The server runs the whole folder, and failures in tests it does not manage are warnings that never block ([§5.5](#55-handling-existing-tests-that-the-change-affects)).
- **Windows:** Flutter and Dart launch through platform-specific launchers, so process spawning must be tested on Windows.
- **Start-up cost:** `flutter test` has a noticeable start-up time, so run time limits must be generous and single-test runs preferred during Red and Green.
- **Duplicate names:** the same test name can appear in different groups, so the full group-qualified name is the identity of a test.
- **Name matching:** a behavior's test is run by its exact full group-qualified name, and the match must resolve to exactly one test. Otherwise verification blocks with a clear message.
- **Location matching:** decode percent-encoded runner locations, normalize Windows separators and drive letters to project-relative paths, then compare case-insensitively on Windows.

---

## 6. Tool Reference

Each entry gives the purpose, a brief behavior description, and boundaries. Server-wide boundaries are in [§9](#9-scope-restrictions--boundaries).

### 6.1 `create_session`
- **Purpose:** Start a new unit-testing effort for one task/feature.
- **Takes:** Title, requirements text, the target (one source file, as a project-relative path), and optional hints the AI noticed (language, framework).
- **Returns:** The session identifier (the file name without its extension), the phase (`discover`), and the next step.
- **Boundary:** Creates and saves the session file (`test_sessions/<target_name>_test.json`) only. Refuses if a session for the same target already exists, and says how to continue or delete it; also refuses distinct target paths that normalize to the same identifier and names both paths ([§5.3](#53-sessions-and-persistence)). Does not scan files, run anything, or decide configuration.

### 6.2 `configure_session`
- **Purpose:** Record configuration that could not be inferred, or that the human wants to override (language, framework, test directory, base test command, and in Generic mode a literal test-file name suffix).
- **Behavior:** Checks that paths exist and lie inside the project; records that the value is human-provided; marks the session Generic if no adapter exists.
- **Boundary:** Records configuration only; never runs tests. The AI relays the human's answer and does not set the command on its own initiative. Allowed in `discover` only; changing configuration later would invalidate the baseline, snapshots, and plan, so it requires a new session. In Generic mode the base command is confirmed by the human through elicitation, showing the exact command and arguments; without elicitation support the command is refused. Nothing is stored beyond the session.

### 6.3 `find_related_tests`
- **Purpose:** Discover existing tests relevant to the target, and infer the configuration ([§5.4](#54-language-framework-and-test-command)).
- **Behavior:** Reads project signals and the test directory, infers language/framework/base command, extracts test names and structure, sets the mode (`new` or `alter`), and saves snapshots of the related test files. For Dart and Flutter, see [§5.6](#56-dart-and-flutter-adapter).
- **Returns:** Configuration status (resolved / ambiguous / needs-input) with evidence, and the list of related test files with test names.
- **Boundary:** Read-only on project files; writes only session data. Reports what exists; does **not** judge whether tests are good or sufficient.

### 6.4 `get_applicable_standards`
- **Purpose:** Give the AI the checklist of standard test cases that apply to this target.
- **Behavior:** The AI supplies applicability tags; the server stores them and returns the matching catalog entries with their minimum counts.
- **Returns:** The filtered checklist, a read-only view.
- **Boundary:** Returns every entry selected by the tags, even if all entries match, without a total count or full-catalog flag. Cannot modify the catalog. Does not inspect source code to choose tags in v1; the AI reports them, and the human sees them at approval.

### 6.5 `submit_coverage_report`
- **Purpose:** Accept and verify the AI's decisions about what is covered and what is missing.
- **Takes:**
  1. an entry for every standard in the checklist: *covered* (citing existing tests), *missing* (with proposed tests), or *not applicable* (with a reason);
  2. tests derived directly from the requirements (name, input, expected outcome);
     any proposed test may be marked a **guard test** with `guard: { reason }` (the rule it protects and why it cannot fail first); Full adapter only;
  3. in `alter` mode, the impact assessment of every related existing test.
- **Behavior:** Applies the validation rules in [§9.3](#93-validation-rules-for-submit_coverage_report) and returns acceptance or a precise list of corrections. Each proposed test may name its test file; when it does not, the adapter proposes the conventional path (for Dart, `test/cart/discount_test.dart` for `lib/cart/discount.dart`).
- **Boundary:** Verifies completeness and consistency only. Does **not** decide whether a cited test truly covers a standard; that remains the AI's judgment, visible to the human at approval.

### 6.6 `suggest_additional_tests`
- **Purpose:** Turn the accepted coverage report into a draft plan for human review.
- **Behavior:** Compiles behaviors from three sources and labels each: standard gaps (*add*), requirement-derived tests (*add*), and existing tests that need modification (*modify*). Presents which tests are new suggestions beyond what already exists. Draft IDs are provisional; approval renumbers b1, b2, and so on in final approved order, after which IDs remain stable. Each behavior has exactly one top-level `filePath` field and no nested copy: the file of the existing test for a modify behavior, or the named or proposed path for a new test. Later approved amendments assign the next unused ID without renumbering approved behaviors.
- **Human gate:** Before compiling, the server asks the human through elicitation, with the planned tests as the prompt, whether to **stop** with the current coverage or **keep looking**. Keep looking needs a comment naming what is missing; the accepted report is cleared and the AI resubmits it ([§9.3](#93-validation-rules-for-submit_coverage_report) is unchanged). Declining or cancelling records nothing, and a client without elicitation is refused. The AI takes no part in the answer.
- **Returns:** On stop, the draft plan, and the session moves to `approval`. On keep looking, the human's comment, and the session stays in `propose`.
- **Boundary:** Compiles only what the accepted report contains. Does not invent tests and writes no test files.

### 6.7 `approve_plan`
- **Purpose:** Collect and record the human's decision on the plan: approve or reject.
- **Presents:** The tags, the evidence behind each *covered* claim, the reasons for each *not applicable*, the impact assessment, and the behaviors in order, each with its provisional ID and bound test file. IDs become stable at approval.
- **Boundary:** Must reflect an actual human decision. The server itself asks the human through MCP elicitation inside the call, with the approval view as the prompt; the AI takes no part in the answer and has no confirmation parameter. If the client does not support elicitation, the call is refused (fail closed) with an explanation. Initial approval → `ready`. Rejection, which may carry the human's comment, → back to `propose` for a fresh report; there is no approve-with-edits, the AI revises and resubmits instead. For an amendment, a rejection discards it and resumes the paused phase. The server revalidates names, file paths, and declared modifications or repairs before locking. Each behavior has one top-level `filePath` inside the test directory; a new Generic file matches the confirmed literal suffix. Initial approval snapshots every bound file; amendment approval snapshots newly bound files. Rejecting an amendment discards it and resumes the paused phase.

### 6.8 `amend_plan`
- **Purpose:** Add or change behaviors after approval when something new is discovered, most commonly existing tests broken by the intended change ([§5.5](#55-handling-existing-tests-that-the-change-affects), Path B).
- **Takes:** Session identifier and one or more appended add, modify, or repair proposals. Each has one top-level `filePath`, concrete test details or an existing test's full name, a nonblank reason, and a named requirement reference.
- **Behavior:** Asks the human to confirm the proposal through elicitation (refused without elicitation support), then saves it and enters `approval` without changing the locked plan. `approve_plan` records a second human decision. Approval snapshots newly bound files, assigns the next unused IDs, and resumes the prior phase. When an active Green or Refactor cycle has approved repairs, it becomes `suspended`; repairs run first and the original cycle resumes afterward. Rejection discards the proposal and restores the prior phase.
- **Boundary:** Cannot remove, reorder, or weaken approved behaviors. Repair requires a named previously passing test reported failed by the latest Full-adapter impact check; a fresh run confirms it still fails at repair start. Generic mode cannot use Path B repair because it lacks per-test evidence. Both amendment submission and approval are real human decisions collected by elicitation.

### 6.9 `start_cycle`
- **Purpose:** Begin the cycle for one pending behavior.
- **Behavior:** Selects the next pending behavior in approved order, or another pending ID. Behavior statuses are pending, active, suspended, and done. While a cycle is suspended, only approved repairs can start. Add and modify behaviors start in `red`; a repair freshly confirms the failing test, snapshots tracked files, and starts in `green`. Records a fingerprint of the target source file for the Red source guard ([§5.5](#55-handling-existing-tests-that-the-change-affects)).
- **Boundary:** Only one active cycle per session. Cannot start before plan approval. Reads the target source file only to hash it and, for a repair, runs the fixed whole-suite command to confirm the failure. Never writes source files.

### 6.10 `write_test_file`
- **Purpose:** Create or replace the test file bound to the current behavior.
- **Takes:** The **complete new content** of the behavior's test file. Patches are not accepted.
- **Behavior:** Writes only the test file fixed in the approved plan for the active behavior. The approval snapshot is taken once; repeat writes in Red replace the complete file content without reading or replacing that snapshot. Checks run in `verify_red` against the approval snapshot.
- **Boundary:** Allowed in `red` (and for a repair behavior's own test). Writes only the bound test file, inside the configured test directory; in Generic mode a new file must match the literal filename suffix from `configure_session`. It reads no test content, but it checks whether the file exists: if the file exists while its approval snapshot is "absent", it refuses and tells the AI to create a fresh session or amend the plan, so a file created after approval is never silently overwritten. Never writes implementation or source files.

### 6.11 `run_tests`
- **Purpose:** Execute tests and return **structured** results, the ground truth for the whole workflow.
- **Takes:** A session identifier, and optionally a scope: the active behavior's test (narrowed) or the whole suite. Used for the baseline and as the AI's own feedback while it works.
- **Behavior:** Runs the base test command with server-built narrowing where the adapter supports it, parses the results, and classifies failures (assertion failure vs. setup/compile error vs. timeout). In `discover` it records the whole-suite baseline.
- **Returns:** Per-test pass/fail, failure classification, error details, which failures are pre-existing, and which are in out-of-scope tests (warnings).
- **Boundary:** Only runs the base command with server-built arguments, never anything the AI supplies. Time-limited. Its results are informational: the verify tools never rely on an earlier run.

### 6.12 `verify_red`
- **Purpose:** Confirm that the active behavior's test is a valid Red and advance to `green`.
- **Behavior:** Runs the target test itself, narrowed by its exact full name, which must resolve to exactly one test (a modify behavior keeps the existing test's full name). It then checks:
  - the test fails with an assertion failure (valid Red); a setup or compile error is a broken Red; a passing test is suspicious, and a modified test must fail against the current code;
  - for an approved **guard test** the expectation is inverted: it must pass, and a failing or broken guard is a finding. All other checks below still apply;
  - the target source file's fingerprint is unchanged (otherwise: implementation belongs in Green);
  - the addition-only rule for add behaviors, and that all other tracked test files are unchanged; for modify and repair behaviors the diff is returned for information;
  - in Generic mode, a passing baseline is required, and a failing suite counts as a weaker, flagged Red.

  On success it saves the post-Red snapshot and moves to `green`.
- **Returns:** Advanced to `green`, or a clear explanation of what is still wrong.
- **Boundary:** Only evaluates; never fixes anything. Cannot be overridden by the AI. Accepted only in `red`. Reads the target source file only to hash it.

### 6.13 `verify_green`
- **Purpose:** Confirm that the behavior is implemented and that no existing tests were broken, then advance to `refactor`.
- **Behavior:** Runs the target test (narrowed) and the whole suite itself, then checks:
  - the Green condition: the target test passes and locked tests (and other tracked test files) are unchanged;
  - the impact check: compares the whole-suite results with the reference ([§5.5](#55-handling-existing-tests-that-the-change-affects)). If impacted tests are found, Green is paused with the list, and the AI follows Path B;
  - in Generic mode, Green means the suite exits 0.

  Failures in out-of-scope tests are warnings and never block. For modify and repair behaviors the diff of the bound file is returned for the human's information and is repeated in the final summary; it is not a new gate.
- **Returns:** Advanced to `refactor`, paused with the impacted tests listed, or what is still wrong.
- **Boundary:** Only evaluates; never fixes anything. Cannot be overridden by the AI. Accepted only in `green`.

### 6.14 `verify_refactor`
- **Purpose:** Confirm that the cleanup broke nothing and finish the cycle.
- **Behavior:** Runs the whole suite itself and checks that there are no new in-scope failures against the reference and that locked and protected tests are unchanged. On success the behavior becomes `done`, the reference is updated with this run, the bound file's final content becomes its protected snapshot, and the session returns to `ready` (or `done` when no behaviors remain).
- **Returns:** Cycle finished, or a clear explanation of what is still wrong.
- **Boundary:** Only evaluates; never fixes anything. Cannot be overridden by the AI. Accepted only in `refactor`.

### 6.15 `get_status`
- **Purpose:** Show where the session stands.
- **Takes:** A session identifier.
- **Returns:** Current phase, configuration status, each behavior's status, and the expected next action.
- **Boundary:** Read-only, available in every phase.

### 6.16 `cancel_session`
- **Purpose:** Let the human drop an abandoned or broken session so the target can start over.
- **Takes:** A session identifier.
- **Behavior:** Asks the human to confirm through elicitation (a client without elicitation is refused). On confirmation it deletes only the session's own file in `test_sessions/`. A session file that fails to load can still be cancelled. Test and source files are never touched; the response lists the bound test files so the human can clean up.
- **Boundary:** Available in every phase. A declined confirmation deletes nothing. The AI cannot cancel on its own.

### 6.17 `suggest_test_data`
- **Purpose:** Give the AI deterministic boundary values for the target's parameters, I/O import advice, and the project's mocking style.
- **Takes:** A session identifier; optionally one symbol (a function name or `Class.method`).
- **Behavior:** Reads the target source to extract signatures, `pubspec.yaml` dev dependencies, and the related-test snapshots. Maps each parameter type to fixed boundary values. Lists I/O imports as advice and never suggests or changes tags. Anything it cannot read goes into `unreadSymbols` so the AI supplies those types by hand.
- **Returns:** Current phase, next step, per-parameter boundary values, I/O import candidates, mocking conventions, unread symbols. Identical input gives identical output.
- **Boundary:** Read-only, `propose` and `red` only, Dart/Flutter (Full) sessions only. Never writes files, changes the plan, returns source text or default-value text, or produces mocks or test code. Implementation guide: `TEST_DATA_HELPER.md`.

---

## 7. Standards Catalog (server-hosted, read-only)

The catalog is the server's reference of what a good unit-test suite should contain. It is **data, not logic**, so entries can be edited without changing server behavior.

**Where it lives and who can change it:**
- It is hosted **on the server** and shipped with it.
- In v1 it changes **only by shipping a new server version**, with changes reviewed like any code change.
- The AI sees the tag vocabulary and all matching entries through `get_applicable_standards` ([§6.4](#64-get_applicable_standards)). A filter may match every entry; the response does not declare a total count or full-catalog status. The AI can **never** edit the catalog.
- Client-supplied or project-specific entries are on the backlog ([§11](#protection-and-catalog)).

Each standard case has:
- an identifier and a short description,
- a **category** (happy path, boundary, invalid input, error handling, state, async, side effects, regression),
- **applicability tags** that say when it is relevant,
- a **minimum count** of tests expected.

The shipped `standards-catalog.json` has 8 categories, 21 valid tags, and 51 starting entries. `minCount` is a floor: 35 entries require 1 test, 11 require 2, and 5 require 3. Matching uses any tag in `appliesTo`; `any` applies to every target, and every `alsoRequires` tag must also be present. Unknown tags are rejected with the valid vocabulary. Optional `ideas` remain in server data but are omitted from responses.

Starter categories:

| Category | Examples |
|---|---|
| Happy path | Typical valid input; optional inputs omitted vs. provided |
| Boundary | Zero, minimum, maximum, off-by-one; empty / single / many items; empty string, whitespace, very long text |
| Invalid input | Missing, null-like, wrong type, out-of-range |
| Error handling | Documented errors raised with correct type/message |
| Async | Failure/rejection and timeout paths |
| Side effects | Dependency (database, network, file system) failure |
| State | Repeated calls give consistent results |
| Regression | A test that reproduces a previously reported bug |

**Known limits:**
- Applicability tags are reported by the AI. Under-tagging would shrink the checklist, so the tags are shown to the human at approval.
- The server cannot judge whether a cited test truly covers a standard. It checks that the cited tests exist and that the count meets the minimum. The human sees the claims at approval.

---

## 8. Implementation Guidance

Build in the order of [§8.2](#82-milestones). Do not start a milestone until the previous milestone's exit criteria are met. [§8.1](#81-component-reference-index) maps every component to the sections that specify it.

### 8.1 Component reference index

| Component | What it is | Specification | Constraints | Milestone |
|---|---|---|---|---|
| Server skeleton | Minimal MCP server with one trivial tool | [Decision log](#decision-log) (server stack) | [§1](#1-rules-for-the-ai-agent-working-on-this-project) | [0](#milestone-0-server-skeleton) |
| Framework adapter layer | Per-framework knowledge: list, run, parse, classify, narrow; Generic fallback | [§5.4](#54-language-framework-and-test-command), [§5.6](#56-dart-and-flutter-adapter) | [§3](#3-design-principles) (principle 10), [§10.1](#101-responses) | [1](#milestone-1-test-runner-and-adapters) |
| `run_tests` | Runs tests, returns structured results, records the baseline | [§6.11](#611-run_tests) | [§9.4](#94-safety-restrictions), [§5.4](#54-language-framework-and-test-command) (test command policy) | [3](#milestone-3-discovery) |
| Session store | Single JSON session file (summary, state, snapshots) in `test_sessions/` | [§5.3](#53-sessions-and-persistence), [§4](#4-glossary) | [§9.2](#92-what-the-mcp-server-is-not-responsible-for-global-non-goals), [§9.4](#94-safety-restrictions) | [2](#milestone-2-session-store) |
| `create_session`, `get_status` | Start a session; show its state | [§6.1](#61-create_session), [§6.15](#615-get_status) | [§5.2](#52-phases-and-what-is-allowed-in-each) | [2](#milestone-2-session-store) |
| Discovery | Find related tests, infer configuration, take snapshots, record baseline | [§6.3](#63-find_related_tests), [§6.2](#62-configure_session), [§5.4](#54-language-framework-and-test-command) | [§5.2](#52-phases-and-what-is-allowed-in-each) (`discover`), [§9.5](#95-per-tool-scope-summary) | [3](#milestone-3-discovery) |
| Standards catalog | Server-hosted standards, read-only view | [§7](#7-standards-catalog-server-hosted-read-only), [§6.4](#64-get_applicable_standards) | [§3](#3-design-principles) (principle 9) | [4](#milestone-4-standards-catalog) |
| `submit_coverage_report` | Accepts and verifies the AI's coverage decisions | [§6.5](#65-submit_coverage_report) | [§9.3](#93-validation-rules-for-submit_coverage_report) | [5](#milestone-5-coverage-report) |
| Plan compilation and approval | Draft plan, human decision | [§6.6](#66-suggest_additional_tests), [§6.7](#67-approve_plan) | [§3](#3-design-principles) (principle 7) | [6](#milestone-6-plan-compilation-and-approval) |
| Phase gating | Rejects tools called in the wrong phase | [§5.2](#52-phases-and-what-is-allowed-in-each) | [§10.2](#102-failure-messages-examples-of-required-clarity) | [6](#milestone-6-plan-compilation-and-approval), [7](#milestone-7-tdd-cycle-and-test-protection) |
| TDD cycle | Red, Green, Refactor with verification | [§6.9](#69-start_cycle), [§6.10](#610-write_test_file), [§6.12](#612-verify_red), [§6.13](#613-verify_green), [§6.14](#614-verify_refactor) | [§3](#3-design-principles) (principles 3, 4) | [7](#milestone-7-tdd-cycle-and-test-protection) |
| Snapshot + diff protection | Detects unauthorized test edits | [§5.5](#55-handling-existing-tests-that-the-change-affects) | [§9.4](#94-safety-restrictions) | [7](#milestone-7-tdd-cycle-and-test-protection) |
| `amend_plan` | Late plan changes, impacted-test handling | [§6.8](#68-amend_plan), [§5.5](#55-handling-existing-tests-that-the-change-affects) | [§3](#3-design-principles) (principles 7, 8) | [8](#milestone-8-plan-amendments-and-impacted-tests) |
| Session cleanup | Deletes finished session files | [§5.3](#53-sessions-and-persistence) | [§9.4](#94-safety-restrictions) | [9](#milestone-9-session-cleanup) |
| Guidance prompt | Tells the AI the workflow order | [§5.1](#51-end-to-end-flow), [§5.2](#52-phases-and-what-is-allowed-in-each) | [§10](#10-conventions) | [10](#milestone-10-guidance-prompt) |

### 8.2 Milestones

#### Milestone 0: Server skeleton
- **Description:** A minimal MCP server with one trivial tool, connected to an inspection client. It proves the connection works before any real behavior exists.
- **Components:** Server skeleton ([decision log](#decision-log): TypeScript with the official MCP SDK).
- **Constraints:** Follow the agent rules in [§1](#1-rules-for-the-ai-agent-working-on-this-project); keep tools small and single-purpose ([§3](#3-design-principles), principle 6).
- **Information:** Nothing from the workflow is built yet.
- **Exit criteria:** The tool is visible and callable from the inspection client.

#### Milestone 1: Test runner and adapters
- **Description:** The foundation: running tests and reading structured results, built on the framework-adapter idea, with the Dart/Flutter adapter and the Generic fallback.
- **Components:** Framework adapter layer and runner service ([§5.4](#54-language-framework-and-test-command), [§5.6](#56-dart-and-flutter-adapter), [§6.11](#611-run_tests)). Register the `run_tests` MCP tool in Milestone 3 after session configuration exists.
- **Constraints:** Only the base command with server-built narrowing, never a command from the AI ([§9.4](#94-safety-restrictions)); time-limited; Generic sessions carry the "reduced guarantees" note ([§10.1](#101-responses)); widget, integration, and end-to-end tests are out of scope ([§9.2](#92-what-the-mcp-server-is-not-responsible-for-global-non-goals)).
- **Information:** Dart/Flutter uses the JSON reporter and name filters ([§5.6](#56-dart-and-flutter-adapter)); the Windows launcher and Flutter start-up time need testing. Failure classification (assertion vs. setup error vs. timeout) is what makes Valid Red checkable later. Failing tests declared with `testWidgets` are marked as out-of-scope warnings ([§5.5](#55-handling-existing-tests-that-the-change-affects)).
- **Exit criteria:** Pass, assertion-failure, and setup-error cases are distinguished correctly for Dart/Flutter; Generic mode works from the exit code.

#### Milestone 2: Session store
- **Description:** Saving and reading sessions as single JSON files with a readable summary, plus the first two session tools.
- **Components:** Session store ([§5.3](#53-sessions-and-persistence)); `create_session` ([§6.1](#61-create_session)); `get_status` ([§6.15](#615-get_status)).
- **Constraints:** One target per session ([§9.2](#92-what-the-mcp-server-is-not-responsible-for-global-non-goals)); files only inside `test_sessions/`, written after every state change; collision refusal; the server deletes only its own files ([§9.4](#94-safety-restrictions)); no recovery tooling ([§11](#session-recovery-and-lifecycle)).
- **Information:** Naming, collision handling, the single JSON file format, snapshot storage, and the session identifier (the file name without its extension) are all decided. See [§5.3](#53-sessions-and-persistence). Phase names come from [§5.2](#52-phases-and-what-is-allowed-in-each).
- **Exit criteria:** Sessions are created, saved as single JSON files with a readable summary, and read back by identifier; same-target collisions are refused with continue-or-delete guidance, and distinct-path identifier collisions are refused with both paths named.

#### Milestone 3: Discovery
- **Description:** Finding existing tests, inferring the configuration, and recording what the world looks like before any change.
- **Components:** `find_related_tests` ([§6.3](#63-find_related_tests)); `configure_session` ([§6.2](#62-configure_session)); baseline run via `run_tests` ([§6.11](#611-run_tests)); snapshots ([§5.5](#55-handling-existing-tests-that-the-change-affects)).
- **Constraints:** Read-only on project files; never guess configuration silently; the AI relays, and does not choose, the command ([§5.4](#54-language-framework-and-test-command)); `run_tests` is baseline-only in `discover` ([§5.2](#52-phases-and-what-is-allowed-in-each)).
- **Information:** Dart/Flutter conventions for locating tests and extracting names, including cross-checking names against the baseline run, are in [§5.6](#56-dart-and-flutter-adapter). Widget tests are excluded from the related-test list. Mode (`new` or `alter`) is decided here.
- **Exit criteria:** Configuration resolves or the AI is told to ask the human; test names are extracted; baseline and snapshots are recorded; mode is set.
- **Test case:** A runner-reported file URL containing percent-encoded spaces and Windows path separators resolves to the discovered project-relative test file.

#### Milestone 4: Standards catalog
- **Description:** The server's standards data and the tool that serves a filtered, read-only view of it.
- **Components:** Standards catalog ([§7](#7-standards-catalog-server-hosted-read-only)); `get_applicable_standards` ([§6.4](#64-get_applicable_standards)).
- **Constraints:** Return every matching catalog entry, even when all match, without a total count or full-catalog flag; the AI cannot edit it; it changes only by shipping a new server version ([§3](#3-design-principles), principle 9).
- **Information:** Starter categories and minimum counts are in [§7](#7-standards-catalog-server-hosted-read-only). Tags come from the AI and are shown to the human at approval.
- **Exit criteria:** Filtering by tags returns every matching entry, including all entries when all match, without a total count or full-catalog flag.

#### Milestone 5: Coverage report
- **Description:** The core verification step: accepting the AI's coverage decisions and rejecting inconsistent ones.
- **Components:** `submit_coverage_report` ([§6.5](#65-submit_coverage_report)).
- **Constraints:** Verifies consistency, never judges semantics ([§3](#3-design-principles), principle 1); all rules in [§9.3](#93-validation-rules-for-submit_coverage_report).
- **Information:** In `alter` mode the impact assessment is part of the report ([§5.5](#55-handling-existing-tests-that-the-change-affects)). Rejection messages follow the examples in [§10.2](#102-failure-messages-examples-of-required-clarity).
- **Exit criteria:** Incomplete or dishonest reports are rejected with clear, actionable messages.

#### Milestone 6: Plan compilation and approval
- **Description:** Turning an accepted report into a draft plan and getting the human's decision. Planning-phase gating is built here.
- **Components:** `suggest_additional_tests` ([§6.6](#66-suggest_additional_tests)); `approve_plan` ([§6.7](#67-approve_plan)); phase gating for planning phases ([§5.2](#52-phases-and-what-is-allowed-in-each)).
- **Constraints:** Approval must be a real human decision and the AI must never approve for itself ([§3](#3-design-principles), principle 7); compilation uses only what the accepted report contains.
- **Information:** Out-of-phase rejections state the current phase and the next allowed step ([§10.2](#102-failure-messages-examples-of-required-clarity)). The approval view shows tags, evidence, waivers, impact, and behaviors.
- **Exit criteria:** Draft plan is compiled; an approved plan is locked; unapproved plans block progress; out-of-phase calls are rejected with guidance.

#### Milestone 7: TDD cycle and test protection
- **Description:** The Red, Green, Refactor loop with verification, and the snapshot + diff protection of tests.
- **Components:** `start_cycle` ([§6.9](#69-start_cycle)); `write_test_file` ([§6.10](#610-write_test_file)); `verify_red` ([§6.12](#612-verify_red)), `verify_green` ([§6.13](#613-verify_green)), `verify_refactor` ([§6.14](#614-verify_refactor)); snapshot + diff, the reference comparison, and the Red source guard ([§5.5](#55-handling-existing-tests-that-the-change-affects)); gating for cycle phases ([§5.2](#52-phases-and-what-is-allowed-in-each)).
- **Constraints:** One active cycle at a time; each behavior writes only its one bound test file, inside the test directory; the addition-only rule in Red; the target source file must not change during Red; locked and protected tests flagged on change ([§9.4](#94-safety-restrictions)); the verify tools run their own tests and never rely on an earlier run; in Generic mode Red needs a passing baseline and Green and Refactor mean the suite exits 0 ([§5.4](#54-language-framework-and-test-command)).
- **Information:** The comparison rules for Green and Refactor are in [§5.5](#55-handling-existing-tests-that-the-change-affects), including the reference that is updated at the end of every finished cycle. A modified existing test keeps its full name and must fail against the current code in Red. Failures in out-of-scope tests are warnings and never block. **Milestone boundaries:** `amend_plan` is not built here (Milestone 8) and session cleanup is not built here (Milestone 9). When `verify_green` finds impacted tests it returns "blocked: needs `amend_plan` (Milestone 8)" and stops. Reaching `done` returns the final summary and leaves the session file in place.
- **Exit criteria:** Valid Red (including the source guard), the addition-only rule, tamper detection on locked and protected files, the Green impact check against the reference, the Refactor check, and the reference update at the end of a cycle all work.

#### Milestone 8: Plan amendments and impacted tests
- **Description:** Handling real-world patches where existing tests break because the requirement intentionally changed behavior.
- **Components:** `amend_plan` ([§6.8](#68-amend_plan)); impacted-test handling and repair behaviors ([§5.5](#55-handling-existing-tests-that-the-change-affects), Path B).
- **Constraints:** Every amendment needs a reason and a traced requirement, always needs human approval, and cannot silently remove or weaken approved behaviors ([§3](#3-design-principles), principles 7 and 8).
- **Information:** An amendment suspends the active cycle and resumes it after approval ([§5.2](#52-phases-and-what-is-allowed-in-each)). Repair behaviors start in `green` because the test is already failing for the intended reason. The pause that leads here comes from `verify_green` and `verify_refactor`.
- **Exit criteria:** A broken existing test is caught, justified, approved, and repaired through the flow; the interrupted behavior resumes and verifies again. Submission and approval both collect a human decision by elicitation. The Full adapter demonstrates this path; Generic repair remains unavailable.

#### Milestone 9: Session cleanup
- **Description:** Finishing the session lifecycle.
- **Components:** Session cleanup ([§5.3](#53-sessions-and-persistence)).
- **Constraints:** On `done`, return the final summary once, then delete only the server's own session file; never touch tests or source ([§9.4](#94-safety-restrictions)).
- **Information:** Interrupted sessions are not handled in v1; their files stay for the user to inspect ([§11](#session-recovery-and-lifecycle)).
- **Exit criteria:** Finished sessions leave no files behind in `test_sessions/`.

#### Milestone 10: Guidance prompt
- **Description:** A prompt that tells the AI the workflow order, so a fresh session follows the flow unaided.
- **Components:** Guidance prompt, based on [§5.1](#51-end-to-end-flow) and [§5.2](#52-phases-and-what-is-allowed-in-each).
- **Constraints:** Must not contradict any boundary in [§9](#9-scope-restrictions--boundaries); must describe the order only and must not contain catalog contents ([§7](#7-standards-catalog-server-hosted-read-only)); follow the response conventions in [§10](#10-conventions).
- **Information:** The guidance describes what to do next; the server's rejections remain the enforcement.
- **Exit criteria:** A fresh AI session completes a full session using only the prompt and the tools.

#### Milestone 11: Extras
Only after the core is stable. See the backlog in [§11](#11-backlog-out-of-scope-for-v1).

---

## 9. Scope, Restrictions & Boundaries

### 9.1 What the MCP server IS responsible for
- Holding session state (saved as JSON files with a readable summary) and enforcing phase order.
- Inferring configuration from project signals and asking for input when it cannot.
- Providing real data (existing tests, baseline, test results).
- Serving a tag-filtered, read-only view of the standards catalog.
- Validating the structure and consistency of what the AI submits.
- Detecting broken claims (e.g. "covered" with a nonexistent test cited).
- Protecting locked and protected tests through snapshot + diff, and flagging unauthorized changes.
- Recording the human's approvals.

### 9.2 What the MCP server is NOT responsible for (global non-goals)
- Writing implementation/source code.
- Generating test content by itself or calling any AI model on its own.
- Deciding *semantically* whether a test is good, whether a standard applies, or whether a test covers a standard.
- Changing the catalog at runtime, whether requested by the AI or by the client.
- Multiple targets in one session.
- Tooling to recover, list, detect stale, expire, or clean up interrupted or abandoned sessions. Continuing a known session by its identifier works, but the server does not check the code is unchanged.
- Persisting project-level settings between sessions.
- Widget tests, integration tests, and end-to-end tests. This server is for unit testing only; those belong to a different server.
- Fetching issues, tickets, or documents from external systems (v1 takes pasted requirements).
- Generating mock data or mocks. `suggest_test_data` ([§6.17](#617-suggest_test_data)) returns boundary-value ideas only, never mocks or test code.
- Version control actions (commit, push, branch) or editing ignore files.
- Running anything other than the base test command with server-built arguments.
- Full-strength support for frameworks other than Dart/Flutter in v1 (the Generic fallback applies).
- Deleting anything other than its own finished session files.

### 9.3 Validation rules for `submit_coverage_report`
1. **Complete:** every standard in the filtered checklist has exactly one entry.
2. **Honest "covered":** every cited existing test must exist in the discovered test list.
3. **Enough evidence:** "covered" cites distinct existing tests. Below `minCount`, at least one cited existing test plus enough concrete proposals to fill the shortfall makes an accepted partial gap. A "missing" entry needs at least one concrete proposal, even if fewer than `minCount`; the human judges plan sufficiency.
4. **Justified N/A:** "not applicable" requires a meaningful reason that a human can read.
5. **Concrete tests:** every proposed and requirement-derived test has a nonblank name, input, and expected outcome. Proposed names are unique across the report and do not collide with discovered existing tests; modifications are declared only in impact entries. Any named test file lies inside the test directory. Generic proposals name a file because no adapter can infer one. A guard test needs a nonblank reason, and Generic mode cannot declare guard tests.
6. **Impact assessed (alter mode):** every discovered related Full-mode test appears exactly once as *unaffected* or *needs modification*, both with a nonblank reason. Every *needs modification* entry also carries a named requirement reference. Generic names are checked against saved snapshots but inventory completeness cannot be proven.
7. **Retagging:** changing tags before plan compilation clears any accepted coverage report and requires resubmission.

### 9.4 Safety restrictions
- **File access:** read/write only within the configured project root, which is the MCP server's working directory; test writes only within the test directory; the server's own deletions only of its session file inside `test_sessions/`. Approval reads every bound test file to snapshot it. The server reads the target source file to fingerprint it, and `suggest_test_data` also reads it to extract parameter signatures (`.dart` only, size-capped at 1 MiB, never echoing source text). The server never writes source files.
- **Commands:** only the base test command with server-built narrowing; no free-form shell.
- **Timeouts:** every test run has a five-minute timeout.
- **Trust model:** the server guards against honest mistakes by the AI. Elicited human decisions (§6.7) and schema validation of the session file (§5.3) catch mistakes, but an AI or user who deliberately edits the session file or the project can still defeat them. The session file is not signed.
- **No hidden side effects:** tools do what their description says and nothing else.
- **Test protection:** changes to locked or protected tests outside an approved behavior are flagged and block verification.

### 9.5 Per-tool scope summary

| Tool | Reads | Writes | Runs processes | Needs human? |
|---|---|---|---|---|
| `create_session` | no | session file | no | no |
| `configure_session` | path checks | session file | no | input comes from the human |
| `find_related_tests` | project signal files, test files | session file (snapshots inside) | no | no |
| `get_applicable_standards` | catalog | session file (tags) | no | no |
| `submit_coverage_report` | session | session file | no | no |
| `suggest_additional_tests` | session | session file | no | no |
| `approve_plan` | session, approved bound test files for snapshots | session file | no | **yes** (elicited) |
| `amend_plan` | session, bound-file path metadata | session file | no | **yes** (elicited) |
| `start_cycle` | session, target source file (hash only), tracked test files for repair | session file | fixed whole-suite command for repair only | no |
| `write_test_file` | session and bound-file path metadata; no test content | the bound test file only | no | no |
| `run_tests` | test results | session file | base command only | no |
| `verify_red` | session, tracked test files, target source file (hash only) | session file (incl. post-Red snapshot) | test command (target test) | no |
| `verify_green` | session, tracked test files | session file | test command (target test + whole suite) | no |
| `verify_refactor` | session, tracked test files | session file (reference, protected snapshot) | test command (whole suite) | no |
| `get_status` | session file | no | no | no |
| `suggest_test_data` | session, target source file (signatures only), related-test snapshots, `pubspec.yaml` | no | no | no |
| `cancel_session` | session file (if readable) | deletes the session file only | no | **yes** (elicited) |

---

## 10. Conventions

### 10.1 Responses
- Every response states the **current phase** and the **suggested next step**.
- Errors say *what* failed, *why*, and *what the AI should do instead*.
- Responses are concise and structured so the AI can act on them without guessing.
- In Generic sessions, every response carries the "reduced guarantees" note.

### 10.2 Failure messages (examples of required clarity)
- Out-of-phase call → "Session is in `approval`. Writing tests is only allowed in `red`. Next: get the plan approved."
- Missing entry → "Standard 'numeric boundaries' has no entry in the report. Mark it covered (cite tests), missing (propose tests), or not applicable (give a reason)."
- Suspicious Red → "The test passed before any implementation. It is either not testing the new behavior or the behavior already exists. Review the test."
- Failing guard → "Guard test must pass on the current code; it was failed (assertion). Fix the test, or ask the human to reject the plan if the rule is not met yet."
- Addition-only violation → "Existing lines in a test file were modified or deleted while adding a new test. Restore them, or declare the change through amend_plan."
- Tampering → "A locked test changed during Green. Restore it or restart the cycle at Red."
- Impacted test → "Green is paused: existing test X now fails. Decide: regression (fix the implementation) or obsolete by requirement (use amend_plan with the requirement it traces to)."
- Name collision → "A session for this target already exists (id: cart_discount_test, phase: green). Inspect its file and continue it with that id, or delete it, then create the session again."
- Distinct-path collision → "Target paths lib/a_b/c.dart and lib/a/b_c.dart both map to identifier a_b_c_test. Choose a distinct target path."
- Out-of-scope failure → "Widget test X failed. It is outside this server's scope and does not block verification; it will be listed in the final summary."
- Source changed in Red → "The target source file changed during Red. Implementation belongs in Green. Restore it and rerun verify_red."
- Ambiguous test name → "The behavior's test name matched 0 or several tests. It must resolve to exactly one test."
- Inconclusive run → "The test run crashed or timed out, so the result is inconclusive. Fix the cause and verify again."

### 10.3 Definition of done
- **Per tool:** behaves as described, respects its boundary, rejects invalid use with a helpful message.
- **Per milestone:** exit criteria in [§8.2](#82-milestones) met and demonstrated with an example run.
- **Per session:** all approved behaviors are `done`, and verification finds no new in-scope failures against the reference (pre-existing failures and out-of-scope warnings excepted; in Generic mode, the suite exits 0). The finished session file is removed.

---

## 11. Backlog (Out of Scope for v1)

Each item must be added as a **new tool or an opt-in setting**, never by widening an existing tool's boundary.

### Multi-target sessions
Deferred because most of the difficulty comes from running several targets at once. Recorded hardships for when this is revisited:

| Area | Hardship |
|---|---|
| Approval | One large plan causes review fatigue; one rejected target blocks the rest. Consider per-target approval. |
| Amendments | A problem in one target would pause all others. Consider per-target pausing. |
| Completion | The session is only done when every target is, delaying cleanup. |
| Cross-target regressions | A change in one module can break another; protection and baselines must be project-wide. |
| Ordering | Behaviors may depend on each other across targets and need explicit order. |
| Configuration | Monorepos may need a different framework or command per target. |
| State size and safety | Nested state grows; session writes need to be atomic. |
| Tool contracts | Every tool needs a target parameter; error messages must name it; the server's own test matrix multiplies. |
| Shared files | Shared helpers and fixtures complicate locking and change detection. |
| AI context | Long multi-target responses make details easier to lose. |
| Scope creep | Sessions tend to grow beyond the original task. |

Design note: keep the target as a distinct part of session state so a later move to several targets does not require a rewrite.

### Session recovery and lifecycle
Deferred under the v1 assumption of uninterrupted sessions ([§5.3](#53-sessions-and-persistence)):
- Listing unfinished sessions and detecting stale ones (for example saved snapshots no longer matching the code). In v1 an existing session can only be continued by its identifier.
- Expiry or automatic cleanup of abandoned sessions. Manual cancel is built (`cancel_session`, [§6.16](#616-cancel_session)).
- Keeping the `test_sessions/` folder out of version control. Currently on hold, since it is tied to abandoned-session handling.
- Persisting project-level settings (such as a human-confirmed test command) between sessions.

### Protection and catalog
- Test-level change detection through the framework adapter (replaces snapshot + diff where available).
- Client-supplied or project-specific catalog entries, read-only for the AI, in a config file in the client's project.

### Other extensions
- Fetching requirements directly from an issue tracker or documentation link.
- Diff-based preprocessing to focus on changed code only.
- Token/size optimization of what is sent to the AI.
- Automatic detection of applicability tags from source code.
- Additional Full adapters beyond Dart/Flutter.
- Coverage-percentage tooling as an additional signal.
- Mock / test data helper (built; see below).
- Human-controlled planning loop (built 2026-11-26, see [§6.6](#66-suggest_additional_tests)). Found in the first Milestone 10 walkthrough attempt (2026-11-23): the AI repeated `get_applicable_standards` and `suggest_additional_tests` several times, and the human had no way to stop it. A later version should let the human decide, through elicitation, whether to keep looking for additional tests or to stop with the current coverage, for example "no additional tests needed". The decision is the human's, never the AI's, and it must not weaken the coverage report validation in [§9.3](#93-validation-rules-for-submit_coverage_report).

### Planned placement: mock / test data helper
Built 2026-11-26: see [§6.17](#617-suggest_test_data) and `TEST_DATA_HELPER.md`. The helper is an **on-demand, read-only tool** (working name `suggest_test_data`), not a step in the main flow.
- **Where it fits:** callable in `propose` (to make proposed inputs and expected outcomes concrete) and in `red` (before the AI writes a test).
- **What it may do:** return deterministic data ideas derived from what the target accepts, such as boundary values for numbers, empty/whitespace/long/unicode strings, empty/single/many collections.
- **Dependency mocking:** it does not generate mocks. It reports which I/O imports the target uses (advice only, never tags) and which mocking conventions the existing tests already use, so the AI follows the project's style.
- **Boundary:** never writes files, never changes the plan, never produces test code. Anything it returns is a suggestion that the AI must place into its coverage report or tests.

---

## 12. Example Walkthrough (conceptual)

**Task:** "Discounts in the shopping cart must now be capped at 50% (previously uncapped)."

1. A session is created with the requirements and one target, `lib/cart/discount.dart`. The session file is `test_sessions/cart_discount_test.json`.
2. The server finds two existing tests in `test/cart/discount_test.dart` and infers a Flutter project from the manifest (mode = `alter`). It saves snapshots, and a baseline run shows both tests pass.
3. The AI reports tags (numeric input, collection of items) and receives the matching checklist.
4. The AI submits its coverage report: happy path *covered* (citing an existing test), numeric boundaries *missing* (with proposed tests), empty collection *missing*, invalid input *not applicable* (with a reason). It adds a requirement test for the cap. In the impact assessment, the test asserting a 60% discount is *needs modification* (the requirement caps it); the other is *unaffected*.
5. The server verifies: every cited test exists, every standard has an entry, counts meet the minimums. It accepts the report and compiles the draft plan.
6. The human reviews the tags, the evidence, the reasons, and the behaviors, removes one proposed test, and approves.
7. For each behavior: the test is written into its one bound file and `verify_red` confirms a genuine failure (for the modified 60% test, it fails against the old uncapped code, and the diff shows only that test's lines changed); the implementation is added until `verify_green` passes (target test passes, locked tests untouched, whole-suite check clean); cleanup happens and `verify_refactor` confirms nothing regressed.
8. During Green on the cap behavior, an order-total test, not declared as affected, starts failing. `verify_green` pauses with that test listed as impacted. The AI recognizes that the test also encodes the old uncapped result, calls `amend_plan` with the requirement it traces to, and the human approves. A repair behavior updates the test, which now passes.
9. When no behaviors remain, the final summary is returned and the session file is deleted.

---

## 13. Open Questions & Decision Log

### Open questions

### On hold (see [§11](#session-recovery-and-lifecycle))
- Session folder vs. version control.
- Any recovery or cleanup handling for abandoned sessions.

### Decision log
| Date | Decision | Status | Reason |
|---|---|---|---|
| 2026-11-09 | Server verifies; AI judges | Decided | Keeps the server simple and deterministic |
| 2026-11-09 | One session per task/feature | Decided | Isolates state and plans |
| 2026-11-09 | Human approval required before any test is written | Decided | Prevents unreviewed test generation |
| 2026-11-09 | Server stack: TypeScript with the official MCP SDK | Decided (earlier choice) | Owner's earlier direction |
| 2026-11-09 | Sessions saved as files in the client's project directory; deleted when marked done | Decided | No leftovers |
| 2026-11-09 | Session files live in `test_sessions/`, one file per session named `<target_name>_test` (extension changed from `.md` to `.json` on 2026-11-10) | Decided | Clear safe zone for the server's own files |
| 2026-11-09 | "Tests unmodified" rule applies to tests newly written or modified in Red; existing tests may change only via declared, approved behaviors | Decided | Real patches change existing behavior ([§5.5](#55-handling-existing-tests-that-the-change-affects)) |
| 2026-11-09 | Configuration is inferred first (task hints, project signals) and the human is asked only when unresolved | Decided | Less friction, no silent guessing |
| 2026-11-09 | v1 = adapter design + one Full adapter + Generic fallback | Decided | Breadth with honest limits |
| 2026-11-09 | First Full adapter targets Dart with Flutter | Decided | The owner's primary stack |
| 2026-11-09 | Standards catalog exposed to the AI as a read-only, tag-filtered view; the AI decides, the server verifies | Superseded | Refined by the matching and response decision below |
| 2026-11-12 | Catalog matching uses any-of `appliesTo`, universal `any`, and all-of `alsoRequires`; the tool exposes vocabulary and all matching entries, without total count or full-catalog flag; `ideas` omitted | Decided | Owner approved matching and complete filtered results |
| 2026-11-12 | Coverage reports accept partial gaps with enough proposals, missing entries with at least one proposal, Generic snapshot-text evidence, and requirement-referenced impact reasons | Decided | Owner resolved Milestone 5 validation |
| 2026-11-13 | Human approval is relayed with `humanConfirmed: true`; the human may edit any plan behavior and the server revalidates before locking | Superseded | Replaced by elicited human decisions (2026-11-20 rows): an AI-sent flag cannot prove a human decided |
| 2026-11-09 | Catalog changes only by shipping a new server version in v1; the AI can never edit it; client-supplied entries on the backlog | Decided | Keeps the standard stable and trusted |
| 2026-11-09 | Test command: the server builds narrowing arguments, the AI never supplies a raw command | Decided | Safe and flexible enough |
| 2026-11-09 | Base command is inferred each session and the human is asked only when it cannot be inferred; not persisted between sessions in v1 | Proposed (owner questioned the need to persist) | With Dart/Flutter inference the human is rarely asked; avoids a second persisted file |
| 2026-11-09 | Multi-target sessions moved to the backlog; v1 has one target per session | Decided | Avoids cross-target complexity until the basic flow works |
| 2026-11-09 | Change detection in v1: snapshot + diff with the addition-only rule; test-level on the backlog | Decided | Catches silent edits in Red without parsing; works in Generic mode |
| 2026-11-09 | v1 assumes uninterrupted sessions; an interrupted session's file stays in the client's directory for the user to inspect; no recovery tooling | Decided | Keeps v1 small |
| 2026-11-10 | Session file name was first planned as the target's own name, with path derivation only on a clash | Superseded | Replaced by always deriving from the path (next row) |
| 2026-11-10 | Session file names are always derived from the target's relative path | Decided | Makes it easy to track down the session, its tests, and its target |
| 2026-11-10 | Session identifier is the session file's name without its extension; the file on disk is the identifier plus `.json` | Decided | Predictable from the target path; lets an existing session be continued |
| 2026-11-10 | Creating a session for a target that already has one is refused, with guidance to inspect and continue the old session or delete it | Decided | No silent overwrite |
| 2026-11-10 | Snapshots were first planned in a folder beside the session file | Superseded | Replaced by embedding them in the session file (next rows) |
| 2026-11-10 | Session file format: one JSON file per session (`summary` first, then `state`, then `snapshots`), snapshots embedded | Decided | Least to build; one atomic write and one file to delete; the summary keeps it readable |
| 2026-11-10 | Unit tests only: widget, integration, and end-to-end tests are out of scope and belong to a different server | Decided | Keeps this server focused |
| 2026-11-10 | The whole `test/` folder is run; failures in tests the server does not manage (widget tests) are warnings that never block verification and are listed in the final summary; the baseline covers the whole suite | Decided | Avoids blocking on tests the server cannot fix, while keeping the regression signal |
| 2026-11-13 | Green is scoped to the active behavior; an impact check inside `verify_green` compares a whole-suite run with the reference; pre-existing failures never count | Decided | Keeps Green focused while still catching broken existing tests |
| 2026-11-13 | `verify_phase` is split into `verify_red`, `verify_green`, and `verify_refactor`; each runs its own tests | Decided | Clear boundaries; no stale runs |
| 2026-11-13 | Generic mode: Red requires a passing baseline (otherwise blocked); Green and Refactor mean the suite exits 0 | Decided | Honest limits without a human attestation path |
| 2026-11-13 | Red source guard: `start_cycle` fingerprints the target source file and `verify_red` blocks if it changed | Decided | Enforces no implementation in Red |
| 2026-11-13 | Each behavior has one test file fixed in the plan; `write_test_file` writes only that file (replaces an earlier choice to bind on first write) | Decided | Location visible at approval; simple checks |
| 2026-11-13 | `write_test_file` sends the complete file content | Decided | Simplest and most predictable; diff protection catches accidental changes |
| 2026-11-13 | Verification tracks related test files and bound test files only, not the whole test directory | Decided (known limitation) | Cheaper; unrelated edits and files created outside the server are not caught by file comparison |
| 2026-11-13 | Files of finished cycles become protected snapshots | Decided | Keeps earlier tests from being changed later |
| 2026-11-13 | Strict comparison against a reference that is updated at the end of each finished cycle | Decided | Result-based detection covers what file tracking does not |
| 2026-11-13 | Defaults accepted: exact one-test name match; stable behavior IDs; informational diffs for modify/repair; Generic test-file pattern; Milestone 7 boundaries for `amend_plan` and cleanup; snapshot read stated; repeat writes allowed; "absent" snapshots | Superseded in part | The snapshot timing and Generic suffix wording are refined by later owner decisions; other listed decisions remain in force |
| 2026-11-16 | Final approved plan IDs are renumbered in approved order; Generic test-file pattern is a literal filename suffix; earlier Milestone 4–6 decisions remain in force | Decided | Owner resolved the remaining Milestone 7 interface choices and retained prior decisions |
| 2026-11-10 | Build the runner service in Milestone 1 and register `run_tests` in Milestone 3 after session configuration exists | Decided | Owner selected the milestone boundary |
| 2026-11-10 | Use a five-minute timeout for every test run | Decided | Owner selected the starting timeout |
| 2026-11-11 | Retain `cross-spawn` for Windows `.bat` and `.cmd` launchers without shell execution | Decided | Owner approved the dependency |
| 2026-11-11 | Use the MCP server's working directory as the configured project root, not a tool input | Decided | Owner selected the root boundary |
| 2026-11-11 | Refuse distinct target paths that normalize to the same session identifier and name both paths | Decided | Owner rejected numeric suffixes |
| 2026-11-17 | Snapshot every approved bound file at approval, including absent files; `write_test_file` never reads test content; older approved sessions without bound snapshots require a fresh session | Decided | Owner accepted the documentation audit recommendation |
| 2026-11-17 | Keep one top-level `filePath` per plan behavior, with no nested copy; remove `ping` after Milestone 10 | Decided | Owner settled the plan shape and temporary inspection tool lifecycle |
| 2026-11-18 | Milestone 8 amendments append behaviors without changing approved ones; approved repairs run before the interrupted cycle resumes; paused behavior status is `suspended` | Decided | Owner settled the repair ordering and visible status |
| 2026-11-18 | Both `amend_plan` submission and `approve_plan` decision require human confirmation; Full-adapter repairs require a fresh named failure and may use any completed per-test failure kind | Superseded in part | Two human gates and the repair evidence rule remain; the confirmation mechanism changes to elicitation (2026-11-20 rows) |
| 2026-11-18 | During repair, only approved pending impacted tests may remain failing; Generic mode cannot use Path B repair | Decided | Owner resolved multiple impacts and Generic limitations |
| 2026-11-20 | Human decisions are collected by the server through MCP elicitation; `humanConfirmed` is removed from `approve_plan` and `amend_plan`; clients without elicitation are refused (fail closed); no approve-with-edits (reject with a comment, then resubmit); both amendment gates stay as two prompts | Decided | Owner decision: the AI must not be able to forge approval |
| 2026-11-20 | Threat model is honest mistakes by the AI; session files carry an HMAC over `state` and `snapshots` with a per-user key outside the project; hand edits unsupported; the Generic base command is confirmed by elicitation | Superseded in part | Signing dropped as too much trouble (next row); threat model and elicited Generic command stay |
| 2026-11-20 | No session signing, no per-user key, no checksum; the session file is trusted, a file failing schema validation is refused with "start a new session and delete this one"; any change that invalidates a session needs a new session | Decided | Owner decision ("1"): signing was too much trouble; the threat model is honest mistakes |
| 2026-11-20 | Resume wording: continuing a known identifier is supported; only listing, stale detection, expiry, and cleanup tooling are non-goals | Decided | Owner decision; removes a contradiction between §5.3 and §9.2 |
| 2026-11-20 | `configure_session` is allowed only in `discover`; a later configuration change needs a new session | Decided | Owner decision; later changes would invalidate baseline and plan |
| 2026-11-20 | `done` is the final response only; `get_status` on a missing session says it finished or never existed | Decided | Owner decision; the file is deleted in the same call |
| 2026-11-20 | A target is exactly one source file path | Decided | Owner decision; matches naming and the source guard |
| 2026-11-20 | Failure classification gains a `runtime error` class, a Valid Red only when the exception originates in the target source file | Decided | Owner decision; stubs that throw are the common real Red |
| 2026-11-20 | Modify and repair diffs are returned by `verify_green` and listed in the final summary, with no new gate | Decided | Owner decision |
| 2026-11-20 | `write_test_file` refuses when the bound file exists but its approval snapshot is "absent" | Decided | Owner decision; prevents silent overwrite |
| 2026-11-26 | Human-controlled planning loop: `suggest_additional_tests` asks the human by elicitation, every call, whether to stop or keep looking; keep looking requires a comment, clears the accepted report and stays in `propose`; no new tool | Decided | Owner decision; from walkthrough finding W-7 |
| 2026-11-26 | `suggest_test_data`: new read-only tool in `propose` and `red`; reads the target source to extract signatures (widens "hash only" for this tool alone); reads `pubspec.yaml` and related-test snapshots for mocking conventions; I/O imports reported as advice, never as tags; boundary values complement the abstract catalog; Generic mode refused | Decided | Owner decision (Q1 to Q10 of `TEST_DATA_HELPER.md`); built and walked through on Windows 2026-11-26 |
| 2026-11-25 | `cancel_session`: new tool, human-confirmed by elicitation, deletes only the session file in any phase (also a damaged one), leaves test and source files in place | Decided | Owner decision; from walkthrough findings W-6 and W-9 |
| 2026-11-23 | Guard tests: declared with a reason in the coverage report, approved by the human with the plan, must pass in Red (then Green and Refactor as usual), listed in the final summary; Full adapter only, not in `amend_plan`. The guidance prompt tells the AI to add throwing stubs before `start_cycle` and to implement only the active behavior in Green | Decided | Owner decision (A+C) after the Milestone 10 walkthrough: a test that protects a rule correct code already meets could never pass Red, so the session could not reach `done` |

### Revision history
- **v0.1:** first draft.
- **v0.2:** Rules moved to the top; configuration inference and Generic fallback; file-backed sessions; existing-test impact handling; baseline run; mock data placement.
- **v0.3:** Catalog exposed to the AI again; test command policy; single target per session; snapshot + diff change detection; recovery tooling moved to the backlog.
- **v0.4:** Session layout (`test_sessions/<target_name>_test.md`); Dart/Flutter adapter section; §8 rebuilt as implementation guidance with a component reference index and per-milestone description, components, constraints, information, and exit criteria, all linked to the specification sections.
- **v0.5:** Session naming, collision handling, and snapshot folder decided; file format proposal (Markdown summary + JSON state block); scope narrowed to unit tests only; open questions reduced to the file format and out-of-scope tests in the full-suite check.
- **v0.6:** Whole-suite runs with out-of-scope (widget) failures as non-blocking warnings; baseline now covers the whole suite; open questions reduced to the session file format.
- **v0.7:** Session file is now one JSON file per session (`summary`, `state`, `snapshots`) with snapshots embedded; the snapshot folder is gone; walkthrough naming corrected; one open question left (session identifier).
- **v0.8:** Session file names are always derived from the target's relative path; the summary records the target path and related test files; identifier example and walkthrough updated.
- **v0.9:** Session identifier decided (file name without extension; file on disk is the identifier plus `.json`); no open questions remain.
- **v0.10:** Milestone 7 feedback resolved: `verify_phase` split into three tools that run their own tests; impact check and strict reference comparison; bound test file per behavior and complete-content writes; Red source guard; Generic-mode rules; protection of finished cycles' files; tracked-file scope and v1 limitations; Milestone 7 boundaries.
- **v0.11–v0.14:** Intermediate revision records are unavailable. Their individual changes are not reconstructed here; v0.15 consolidated the retained Milestone 4–6 decisions.
- **v0.15:** Restored the previously approved Milestone 4–6 decisions retained by the owner, and clarified final behavior IDs and Generic filename suffixes for Milestone 7.
- **v0.16:** Reconciled audit findings: collision refusal, runner location matching, single plan file path, approval-time snapshots, amendment decision flow, milestone boundaries, and Green/done wording.
- **v0.17:** Defined Milestone 8 amendment submission, separate approval, suspended-cycle ordering, repair evidence, multiple-impact exceptions, and Generic repair boundary.
- **v0.18:** Elicited human decisions replace `humanConfirmed`; threat model; resume wording, `configure_session` and `done` clarified; target defined as one source file; runtime-error Red class; modify and repair diffs in the final summary; overwrite guard for absent bound files. Code not yet changed.
- **v0.19:** Session signing (HMAC, per-user key) dropped; the session file is trusted and an invalid file means a new session; signing-key open question removed. The code rework for the v0.18 and v0.19 decisions is implemented (elicitation, runtime-error Red, diffs in the final summary, write guard, BOM and path fixes).
- **v0.20:** Backlog: human-controlled planning loop (§11), from the first Milestone 10 walkthrough attempt. Implementation note: human decisions are still collected by elicitation, now through the multi-round-trip `input_required` flow of protocol revision 2026-07-28.
- **v0.21:** Guard tests (decision 2026-11-23): §4 glossary, §6.5, §6.12, §9.3 rule 5, §10.2.
- **v0.22:** `cancel_session` (decision 2026-11-25): §6.16, §9 table, §11.
- **v0.23:** `suggest_test_data` approved and built (decision 2026-11-26): §6.17, §9.2, §9.4, §9.5, §11.
- **v0.24:** Human-controlled planning loop built (decision 2026-11-26): §6.6, §11.
