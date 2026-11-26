# TEST_DATA_HELPER.md

Implementation guide for the backlog item "mock / test data helper" (`guide.md` §11, "Planned placement"). Read `CLAUDE.md` first. `guide.md` wins on any conflict: stop and ask the owner.

**Status:** backlog. Build nothing until the owner approves this document and the decision-log row in section 2.

---

## 1. What you are building

One new read-only tool, `suggest_test_data`. It hands the AI deterministic **boundary** values for the target's parameters, names the I/O imports the target uses, and reports the mocking style the related tests already use. The AI places the ideas into its coverage report or tests. The tool changes nothing.

Follow the existing tool pattern: logic in its own module, a thin tool file, phase gate, `currentPhase` and `nextStep` in every response. Model it on `src/tools/getApplicableStandards.ts` and `src/standardsCatalog.ts`.

## 2. Decisions

Decided by the owner (2026-11-26):
- The server reads the target source file to extract signatures.
- Mocking conventions come from the related-test snapshots already in the session.
- This guide lives in its own file until the owner merges it into the blueprint.

**Boundary change to log before any code.** `CLAUDE.md` §4 and `guide.md` §9.5 say the target is read only to hash it. This tool widens that to "read to extract signatures", for this one tool. `sourceHash` and the Red source guard stay untouched, and no other tool reads source. Apply the change everywhere the "hash only" wording lives: `CLAUDE.md` §4, `AGENTS.md`, `guide.md` §9.4 and §9.5. Do it only with the owner's explicit approval (`CLAUDE.md` §10).

**Answered by the owner (2026-11-26):** Q1 approved; Q2 approved (read `pubspec.yaml`); Q3 the catalog stays abstract guidance only; Q5 to Q10 approved as listed. Q4 option A: keep `dependencies` as advice.

| # | Question | Default |
|---|---|---|
| Q1 | Approve the widening and its exact wording in the four places above? | approved |
| Q2 | Also read `pubspec.yaml` for `mockito` / `mocktail`? In `new` mode there are no related tests, so snapshots are empty | approved: declared packages come from `dev_dependencies`; reuse the existing pubspec read in `src/testRunner/adapter.ts` |
| Q3 | How do boundary values relate to the catalog `ideas` (51 entries)? | approved: catalog keeps abstract advice, this file holds per-type values only; never copy catalog text |
| Q4 | `dependencies` overlaps the backlog item "automatic tag detection". Keep it? | approved, option A: import-based candidates only, labelled as advice; the tool never sets or suggests tags, so the §11 tag-detection item stays untouched |
| Q5 | Allow `ready` too, so data can be chosen before `start_cycle`? | approved: `propose` and `red` only, as in §11 |
| Q6 | Generic mode | approved: refuse; no `reducedNote` in this tool |
| Q7 | User-defined types | approved: no ideas; same-file enums recognized |
| Q8 | Source size cap | approved: 1 MiB |
| Q9 | Echo default-value text? | approved: no; `hasDefault` only |
| Q10 | `guide.md` §9.2 "Generating mock data" | approved: stays; add one clause: ideas only, never mocks or test code |

## 3. Tool contract

| Item | Rule |
|---|---|
| Input | `identifier`; optional `symbol`: a function name or `Class.method`. An ambiguous name is an error that names the candidates |
| Phases | `propose`, `red`. Others rejected with `phaseError` |
| Target | Must end in `.dart`. Check size with `stat` before reading; over the cap refuses and says so. Real path inside the project root, same rule as `sourceHash` (`src/cycle/shared.ts`); symlinks that leave the root are refused |
| Reads | The target source and the session's snapshots. Writes nothing, not even the session file |
| Output | `currentPhase`, `nextStep`, `parameters`, `dependencies`, `mockingConventions`, `unreadSymbols` |
| Determinism | Same source, snapshots and input give byte-identical output. Normalize CRLF and strip a BOM before extracting |
| Order | `parameters` keep declaration order (position matters). Sort symbols, `dependencies`, `mockingConventions`, `unreadSymbols` alphabetically. `ideas` keep the data file's order |
| Never | Default-value text, source snippets, test code, mocks, plan changes, catalog `ideas`, or a "full catalog" claim. Names and declared types are allowed |

`parameters`: per symbol, per parameter: `name`, `type`, `nullable`, `named`, `required`, `hasDefault`, `ideas` (`{ label, value }` list). An unresolved type gets `ideas: []` and `kind: "unresolved-type"`. A same-file enum gets `kind: "enum"` and "cover every value".
`dependencies`: imports matching the I/O package list in the data file. Candidates, not facts: label the field as advice and never suggest or change tags (guide §11 tag detection stays backlog).
`mockingConventions`: `declaredPackages` (`mockito` / `mocktail` from `pubspec.yaml` `dev_dependencies`; a missing or unreadable pubspec gives `unknown`), plus per related-test snapshot the packages and mock or fake class names found. The snapshot part covers related tests only; empty means unknown, not none.
`unreadSymbols`: each symbol the extractor could not read, with the reason. The AI then supplies those types by hand in its coverage report.

## 4. Build steps

Do them in order. A step is done only when its criterion is demonstrated.

1. **Boundary data file** `test-data-boundaries.json` at the repo root, next to `standards-catalog.json`, loaded the same way and shipped with the package. Fixed values:
   - `int`: 0, 1, -1, 2^31-1, -2^31, 2^53 (as the Dart web limit)
   - `double`: 0.0, -0.0, 0.1, 1e-9, 1e15, NaN, infinity, -infinity
   - `num`: the `int` and `double` sets
   - `String`: empty, one space, whitespace only, one character, 1000 characters, `é`, an emoji, a newline inside
   - `bool`: true, false
   - `List<T>`, `Set<T>`: empty, one element, many elements, duplicates (list only)
   - `Map<K,V>`: empty, one entry, many entries
   - `DateTime`: epoch, a leap day, a month end, a DST change
   - `Duration`: zero, one microsecond, negative, very large
   - nullable `T?`: adds `null`
   - the I/O package list: `dart:io`, `dart:html`, `package:http`, `package:dio`, `package:sqflite`, `package:shared_preferences`, `package:path_provider`

   *Done when* a test checks each type above has exactly these labels, in this order.
2. **Signature extractor** `src/dartSignatures.ts`. Strip comments and string literals with a small tokenizer first, never with regexes alone.
   - Supported: top-level functions; class methods; unnamed and named constructors; positional, optional, named and required parameters; default values containing commas, braces or strings; nested generics such as `Map<String, List<int>>`; trailing commas; multi-line signatures; annotations; `covariant` and `late`; `this.x` and `super.x` parameters (type from the field when declared in the same class, else `unresolved-type`).
   - Always `unreadSymbols`: function-typed parameters, record types, `typedef` aliases, operators, getters and setters, extension methods, `part`/`part of` content, any signature the tokenizer cannot close. Private (`_`) symbols are skipped.

   *Done when* a test covers each supported form, a test lists each always-unread form, a malformed file returns `unreadSymbols` and not an exception, and a golden test passes on `lib/pass.dart` from the Flutter fixture (copy it into `test/` data; do not depend on the sibling folder).
3. **Convention scan** `src/mockingConventions.ts`. Read `dev_dependencies` through the existing pubspec reader. Find `package:mockito`, `package:mocktail`, `@GenerateMocks`, `extends Mock`, and `Fake` / `Mock` class names in snapshot text. Look up snapshots with `fileKey` / `snapshotKey` so Windows case differences match. *Done when* tests with mockito, mocktail, both, and neither (in pubspec and in snapshots) return the expected sorted results, and an empty-snapshot session returns an empty list.
4. **Logic module** `src/testData.ts` joining steps 1 to 3 for one session. Extract the real-path-inside-root read check from `sourceHash` into one shared helper and use it in both places. *Done when* a known source and snapshots return the full expected object twice, byte-identical, and `sourceHash` tests still pass.
5. **Tool file** `src/tools/suggestTestData.ts`, registered in `src/index.ts` (tool count 16 to 17). *Done when* tests show: rejected in `ready`; accepted in `propose` and `red`; Generic refused; non-`.dart` target refused; over-cap file refused; symlink outside the root refused; an ambiguous `symbol` named with candidates; the session file byte-identical before and after.
6. **Guidance prompt**: one line in `src/guidancePrompt.ts` placing the tool in `propose` and before writing a test in `red`. No catalog content. *Done when* `test/guidancePrompt.test.ts` asserts the line.
7. **Real run** on Windows: call the tool through the MCP Inspector on a session for `lib/pass.dart` in the Flutter fixture project, and once in a fresh-session walkthrough. *Done when* the Inspector output lists the symbols of `lib/pass.dart` with their parameters and fixed ideas, and no `unreadSymbols` for plain signatures. If the fixture path differs, say where it was found.

## 5. Boundaries and Windows notes

- Zod validates input. Log to stderr only. `any` needs a comment.
- Compare paths with `fileKey` from `src/`, never by hand.
- Tests live in `test/`, use `node:test`, and follow `test/standardsTool.test.ts`.
- Keep tool names distinct for the AI: `suggest_test_data` next to `suggest_additional_tests` is close; the descriptions must say which does what.

## 6. Docs

Applied 2026-11-26 (owner-approved): `guide.md` §6.17 (marked planned), §9.2, §9.4, §9.5, §11, decision log, revision history v0.23; the reading exception in `CLAUDE.md` and `AGENTS.md` §4.

When the tool is built: add its row to the `CLAUDE.md` and `AGENTS.md` §5.1 tool table (both files), drop the "planned" labels in `guide.md` §6.17, §9.5, §9.4 and §11, and update the tool count in `IMPLEMENTATION.md`.

## 7. Report when done

Follow `CLAUDE.md` §8: what was built and files changed, commands run with output summary, each criterion in section 4 marked met or not met with evidence, and any deviation needing approval. Then stop and wait.
