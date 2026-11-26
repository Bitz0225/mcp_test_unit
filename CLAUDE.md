# CLAUDE.md

Instructions for AI coding agents implementing the **Unit Test Helper MCP Server**.
Read this file first. The full specification is the blueprint at `guide.md` (adjust the path if it lives elsewhere). Section numbers written as §N refer to the blueprint. This file is the short, enforceable version; the blueprint has the detail.

If this file and the blueprint disagree, or the blueprint disagrees with itself, **stop and ask the owner**. Do not pick one silently.

---

## 1. What this project is

An MCP server that guides an AI assistant through a disciplined, test-first workflow for **unit testing one task or feature**. It is a **referee and context provider, not a thinker**: the AI assistant reasons and writes tests; the server supplies facts and standards, enforces structure, verifies claims, protects existing tests, and tracks progress (§2, §3).

- **Scope:** unit tests only. Widget, integration, and end-to-end tests are out of scope by design.
- **First fully supported stack:** Dart with Flutter. Other stacks run in a reduced-guarantee Generic mode.
- **Server stack:** TypeScript with the official MCP SDK.
- **Developer environment:** Windows. Paths, process spawning, and line endings must be Windows-safe.

---

## 2. Working agreement (non-negotiable)

1. **Read before building.** Before starting a milestone, read every blueprint section linked from it in §8.2.
2. **Build in order.** Milestones run 0 to 10 (§8). Do not start one until the previous one's exit criteria are demonstrated.
3. **One tool, one job.** Do not merge tools or widen a tool's responsibility.
4. **Never loosen a boundary to make something easier.** Propose the change to the owner instead.
5. **Prefer asking over assuming.** If a requirement is ambiguous, list the options and ask.
6. **Stay in scope.** Anything in §9.2 (non-goals) or §11 (backlog) is off limits unless the owner says otherwise.
7. **Show evidence.** "Done" means demonstrated with a real run, not asserted.
8. **Do not silently resolve decisions.** Decided items stay decided. New open questions go to the owner.
9. **Keep the docs current** (see section 10 below).

---

## 3. Milestone map

After finishing a milestone, report evidence (section 8 below) and **wait for the owner's go-ahead** before starting the next.

| # | Milestone | Blueprint |
|---|---|---|
| 0 | Server skeleton with one trivial tool, callable from an inspection client | §8.2 |
| 1 | Test runner service and adapters: structured results, failure classification, Dart/Flutter Full adapter, Generic fallback; register `run_tests` in Milestone 3 | §5.4, §5.6, §6.11 |
| 2 | Session store: JSON session file in `test_sessions/`, `create_session`, `get_status` | §5.3, §6.1, §6.15 |
| 3 | Discovery: `find_related_tests`, `configure_session`, whole-suite baseline, snapshots | §6.2, §6.3, §5.4 |
| 4 | Standards catalog (server data) and `get_applicable_standards` | §7, §6.4 |
| 5 | `submit_coverage_report` with all validation rules | §6.5, §9.3 |
| 6 | `suggest_additional_tests`, `approve_plan`, planning-phase gating | §6.6, §6.7, §5.2 |
| 7 | TDD cycle: `start_cycle`, `write_test_file`, `verify_red`, `verify_green`, `verify_refactor`, snapshot + diff protection | §6.9 to §6.14, §5.5 |
| 8 | `amend_plan` and impacted-test handling (modify and repair behaviors) | §6.8, §5.5 |
| 9 | Session cleanup on `done` | §5.3 |
| 10 | Guidance prompt describing the workflow order | §5.1, §5.2, §10 |

Milestone 11 (extras) and everything in §11 is **backlog**: do not build it.

**Milestone boundary:** Milestone 8 adds `amend_plan` and repairs; session cleanup remains Milestone 9. Reaching `done` returns the final summary and leaves the session file in place until cleanup is implemented.

---

## 4. Hard boundaries: never do these

**The server must never:**
- write implementation or source code, generate test content itself, or call any AI model on its own;
- run free-form shell commands. It may only run the project's **base test command** with **server-built** narrowing arguments. The AI never supplies a raw command;
- read or write outside the configured project root. Test writes go only inside the test directory. The server deletes **only its own session file** inside `test_sessions/`, never tests or source. At approval it reads every bound test file to snapshot it; it reads the target source file only to hash it, except that read-only `suggest_test_data` (see `TEST_DATA_HELPER.md`) also reads it to extract signatures;
- let the AI (or a client) edit the standards catalog. The catalog is server-hosted, read-only to the AI, and changes only by shipping a new server version. The tag-filtered response may include every entry when all match, but never declares a total count or full-catalog status;
- approve a plan or decide that coverage is enough on the human's behalf. `suggest_additional_tests`, `approve_plan` and `amend_plan` need a real human decision, collected by the server itself through MCP elicitation. There is no AI-sent confirmation flag, and a client without elicitation is refused (fail closed). There is no approve-with-edits: rejection carries a comment and the AI resubmits;
- guess configuration silently, or accept "tests pass / fail" without an actual test run;
- support multiple targets per session, recover or list or expire interrupted sessions, persist project-level settings between sessions, fetch issues or documents from external systems, or perform version control actions or edit ignore files.

**You (the implementing agent) must never:**
- add a dependency without asking the owner;
- commit, push, or create branches unless asked;
- change a decided row in the blueprint's decision log. Mark it superseded and log the new decision, only with the owner's approval.

---

## 5. Core design (compact reference)

### 5.1 Phases and tools (§5.2, §6)

Phases: `discover` → `propose` → `approval` → `ready` → `red` → `green` → `refactor` → back to `ready` (next behavior) → `done`.
Transitions between planning phases are automatic. A tool called in the wrong phase is **rejected** with the current phase and what is allowed next.

| Tool | Allowed in | Role |
|---|---|---|
| `create_session` | entry point | Start a session for one target. Refuses if that target already has a session |
| `configure_session` | `discover` only | Record human-provided configuration the server could not infer; a Generic base command is confirmed by the human through elicitation. A later change needs a new session |
| `find_related_tests` | `discover` | Read-only scan; infer config; list existing tests; set mode (`new` or `alter`); save snapshots |
| `run_tests` | `discover` (baseline only), `red`, `green`, `refactor` | Run the base command, optionally narrowed to the active behavior's test or the whole suite; return structured results (informational: the verify tools never rely on an earlier run) |
| `get_applicable_standards` | `propose` | AI reports tags; server returns the tag-filtered checklist |
| `submit_coverage_report` | `propose` | Verify the AI's covered / missing / not-applicable decisions |
| `suggest_additional_tests` | `propose` | The human decides by elicitation to stop with the current coverage or keep looking (a comment is required to keep looking: the report is cleared and the AI resubmits); on stop, compile the accepted report into a draft plan (provisional IDs, one top-level `filePath` per behavior) |
| `approve_plan` | `approval` | Record the human's decision; snapshot every approved bound file |
| `amend_plan` | `ready`, `red`, `green`, `refactor` | Submit appended behaviors; the human confirms the proposal by elicitation, then decides separately in `approval` |
| `start_cycle` | `ready` | Start the next pending behavior in approved order, or one named by its stable ID; hash the target source file; for repair, confirm its failure with a fixed whole-suite run before entering `green` |
| `write_test_file` | `red` (and a repair behavior's own test) | Write the **complete content** of the behavior's one bound test file, inside the test directory only |
| `verify_red` | `red` | Run the target test; check valid Red, source guard, addition-only rule; advance to `green` |
| `verify_green` | `green` | Run the target test and the whole suite; check Green and the impact check; advance to `refactor` or pause |
| `verify_refactor` | `refactor` | Run the whole suite; check no new in-scope failures; finish the cycle |
| `get_status` | any | Read-only state of a session, by identifier |
| `suggest_test_data` | `propose`, `red` | Read-only boundary values per parameter, I/O import advice, and mocking conventions; reads the target source for signatures; Dart/Flutter only |
| `cancel_session` | any | Delete only the session's own file after the human confirms by elicitation; test and source files stay |

### 5.2 Sessions (§5.3)

- One session per task, **exactly one target**, which is one source file path relative to the project root. One JSON file per session in `test_sessions/` at the client's project root.
- **Name:** always derived from the target's relative path: remove the leading `lib/` and the extension, replace separators with underscores, lowercase snake_case, replace characters not allowed in file names. Example: `lib/cart/discount.dart` gives `cart_discount_test.json`.
- **Identifier:** the file name without its extension (`cart_discount_test`). The file on disk is always the identifier plus `.json`.
- **File sections, in this order:** `summary` (target path, related test files, phase, config status, behavior statuses, next step), `state`, `snapshots` (test file copies stored exactly as read).
- The server reads back `state` and `snapshots` only. `summary` is regenerated on every write. The session file is trusted: there is no signing or checksum. A file that fails schema validation is refused with "start a new session and delete this one"; hand edits are unsupported. The threat model is honest mistakes by the AI, not an AI or user who deliberately edits files it can reach.
- Write after every state change via a temporary file that then replaces the session file.
- Same-target collision: refuse, include the existing session's identifier and phase, tell the user to inspect and continue it or delete it. Distinct target paths that normalize to the same identifier are also refused, with both paths named.
- On `done`: return the final summary once, then delete the session file. `done` is the state of that final response only; `get_status` on a missing session says it finished or never existed. Continuing a known identifier works; listing, stale detection, and expiry are non-goals.
- Compare snapshots with line endings normalized.

### 5.3 Configuration and adapters (§5.4, §5.6)

- Resolve language, framework, test directory, and base command in this order: task hints, project signals, then the human via `configure_session`. Status is `resolved`, `ambiguous`, or `needs-input`. Never guess silently.
- The base command is fixed for the session and not stored afterwards. Narrowing arguments are built by the server.
- **Full** adapter (Dart/Flutter): `pubspec.yaml` with the Flutter SDK means `flutter test`, otherwise `dart test`; tests are `*_test.dart` under `test/` (mirroring `lib/`); JSON reporter for structured results; narrow with a file path and `--plain-name` or `--name`; ignore `testWidgets`; classify failures as assertion failure, setup error, or timeout. Decode and normalize runner file locations to project-relative paths before matching, case-insensitively on Windows. CLI options vary by version: verify them against the installed version and fail clearly if output is not understood.
- **Generic** fallback: exit code only, a command the human confirmed through elicitation, AI-supplied test names (checked as text in saved related-test snapshots). Every response in a Generic session carries a "reduced guarantees" note. In Generic mode Red needs a passing baseline (otherwise it is blocked), Green and Refactor mean the suite exits 0, and a new test file must match the literal filename suffix recorded through `configure_session`.

### 5.4 Coverage report validation (§9.3)

The AI decides; the server verifies. Reject with precise corrections unless:
1. every standard in the filtered checklist has exactly one entry;
2. every cited existing test exists in the discovered list;
3. "covered" cites distinct existing tests; below the minimum count it becomes an accepted partial gap only when concrete proposals fill the shortfall. A "missing" entry needs at least one proposal, even below the minimum; the human judges plan sufficiency;
4. "not applicable" has a human-readable reason;
5. every proposed and requirement-derived test has a name, input, expected outcome, and a unique new name; modifications appear only in impact entries; a test marked as a guard (`guard: { reason }`) needs a nonblank reason, and Generic mode cannot declare guards;
6. in `alter` mode, every discovered Full-mode related test is classified exactly once as *unaffected* or *needs modification*. Both need reasons; modifications also need a named requirement reference. Generic names are checked in saved file text but inventory completeness cannot be proven;
7. retagging before plan compilation clears an accepted report and requires resubmission.

### 5.5 TDD cycle and test protection (§5.5)

- **One behavior per cycle.** Kinds: add, modify, repair. Draft IDs are provisional; approved IDs are stable (b1, b2, and so on). Amendments append behaviors with the next unused IDs and cannot change approved ones. Statuses include pending, active, suspended, and done. Each behavior has exactly one top-level `filePath` and no nested file path; a modify behavior's path equals the existing test's file. `write_test_file` writes only that file and always sends its **complete content**. Repeat writes in Red are allowed and replace the content.
- **Red** (`verify_red` runs the target test itself, by its exact full name, which must resolve to exactly one test): a new test must fail with an assertion failure (valid Red). A runtime error (for example a stub throwing `UnimplementedError`) is a valid Red only when the exception originates in the target source file. A setup or compile error is a broken Red. A passing test is suspicious, except an approved **guard test** (one that protects a rule correct code always meets, declared in the coverage report and approved with the plan; Full adapter only): it must pass, and the final summary lists it. A modified existing test keeps its full name and must fail against the current code. For add behaviors the **addition-only rule** applies to the bound file: only added lines are allowed, and any modified or deleted line is flagged. Other tracked test files must be unchanged. **Red source guard:** `start_cycle` hashes the target source file, and `verify_red` blocks if it changed.
- **Green** (`verify_green` runs the target test and the whole suite itself): Green is scoped to the active behavior: the target test passes and locked tests are unchanged. The **impact check** compares the whole-suite run with the reference. Impacted tests pause Green; they do not fail it.
- **Refactor** (`verify_refactor` runs the whole suite): no new in-scope failures against the reference, and locked and protected tests unchanged. On success the behavior is done, the reference is updated, and the bound file's final content becomes protected.
- **Reference comparison:** the reference is the baseline, updated at the end of every finished cycle. Tests are identified by file plus full name. These **block**: passed then fails or its file fails to load, passed then skipped, passed then missing, and a new failing test other than the active behavior's own. These are ignored: failed then still failing (pre-existing) and skipped then skipped. A runner crash or timeout is inconclusive and blocks. There are no automatic reruns.
- **Protection groups:** locked (written or modified in Red this cycle), protected (related existing tests declared unaffected, and the bound files of finished cycles), approved-for-change (named by an approved modify or repair behavior).
- **Tracked files:** the related test files found at discovery plus every approved bound test file. Approval snapshots all bound files; a file that does not exist yet is recorded as `null` ("absent"). Amendment approval snapshots newly bound files. `write_test_file` reads no test content (it only checks existence: it refuses when the file exists while its snapshot is `null`) and repeat writes retain the approval snapshot. Older approved sessions missing a bound snapshot must be replaced with a fresh session. Diffs for modify and repair behaviors are returned by `verify_green`, repeated in the final summary for the human, and are not a gate.
- **Baseline:** a whole-suite run in `discover`. Pre-existing failures are recorded and never blamed on the cycle.
- **Impacted tests (Path B):** the AI decides: regression (fix the implementation) or obsolete by requirement (`amend_plan` confirmed by the human through elicitation, separate human approval, then a repair behavior). A repair needs a named previously passing Full-adapter test that still fails in a fresh run; any completed per-test failure kind qualifies. Generic mode cannot use Path B repair.
- **Amendment decision:** `approve_plan` records the human's approval or rejection. Approval snapshots new bound files. An approved repair runs before the interrupted Green or Refactor cycle resumes; the paused behavior has status `suspended`. During repairs, only other approved pending impacted tests may remain failing. Rejection discards the amendment and restores the prior phase.
- **Out-of-scope tests:** failures in widget tests are warnings. They never block and are listed in the final summary. If the adapter cannot tell whether a failing test is a widget test, treat it as a unit test.
- **v1 limitations:** unrelated test files edited, or new test files created outside the server, are not caught by file comparison (a broken, skipped, or deleted test still shows in the whole-suite comparison); helper files outside the tracked files are not watched; modified lines cannot be matched to specific tests; the source guard watches only the target source file.

### 5.6 Response conventions (§10)

- Every response states the **current phase** and the **suggested next step**.
- Errors say what failed, why, and what the AI should do instead.
- Failure messages follow the examples in §10.2.

---

## 6. Implementation defaults (not specified in the blueprint)

These are defaults to keep the codebase consistent. Ask before deviating.

- TypeScript in strict mode; no `any` without a comment explaining why.
- Validate every tool input with a schema library (Zod).
- With the stdio transport, **never write anything but protocol messages to stdout**. Log to stderr.
- One module per tool. Keep the adapter layer, session store, standards catalog, and test-protection logic as separate modules.
- The standards catalog is a **data file**, not code, and is exposed only as a tag-filtered view, never labeled as the full catalog even if all entries match.
- Server outputs must be deterministic: the same input gives the same findings.
- Windows-safe: use the `path` module, compare paths case-insensitively, handle platform launchers for `flutter` and `dart`, normalize line endings when diffing, and test on Windows.
- Keep code, comments, and docs in English.

---

## 7. Confirm with the owner before Milestone 0

The blueprint does not decide these. Ask, and do not choose silently:
1. Package manager and Node version.
2. Test runner for the server's own tests.
3. Repository layout (source, tests, where the blueprint lives).
4. Whether to pause for the owner's go-ahead after every milestone (assumed yes).

---

## 8. Verification and reporting

The server has its own tests. Each milestone needs:
- automated tests for the logic it adds (validation rules, phase gating, diff rules, naming rules, and so on);
- a demonstration against its exit criteria in §8.2, for example through the MCP Inspector.

After each milestone, report:
1. what was built and which files changed;
2. the commands run and a summary of their output;
3. each exit criterion marked met or not met, with evidence;
4. any deviation, assumption, or decision that needs the owner's approval.

Then stop and wait.

---

## 9. Stop and ask when

- a requirement is ambiguous, or two parts of the blueprint conflict;
- a tool would need a wider boundary, a new tool, or a new dependency;
- something falls under the non-goals (§9.2) or the backlog (§11);
- an exit criterion cannot be met as written;
- a decided row would have to change.

---

## 10. Keeping documents current

- When the owner changes a decision, update the blueprint: the relevant section, the decision log (mark the old row *Superseded*, add the new one), and the revision history.
- If a blueprint change affects this file, update this file in the same change.
- Never record a decision as *Decided* without the owner's explicit approval.
- Keep `AGENTS.md` and `CLAUDE.md` identical in content; update both together.
