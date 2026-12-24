# Changelog

English | [中文摘要](CHANGELOG.zh-CN.md)

All notable changes to this project are documented in this file. Versions
follow the phase plan in the README roadmap.

## [0.432.0-dev] - 2026-12-24

Development branch (`develop`): rebuilt from `main` v0.431.0 + baseline upgrade
to dsh `0.3.0-rc.5` (preview lock; local app `0.3.0-rc.2` verified). Tracks
upstream breaking changes in [UPSTREAM-BREAKING.md](UPSTREAM-BREAKING.md)
(UB-001..UB-024, all resolved). Development upstream verification:
`dsh-v0.4.0-alpha.1` / `upstream/master` HEAD `e018ed8b99` (11 `!:` commits).
- **UB-023 (subagent structured output protocol removal)**: `runSubagent` no
  longer passes `outputSchema` to `ctx.subagents.startActivation`; card/wiki
  JSON Schemas are serialized into prompts, and `parseSubagentJson` extracts
  structured JSON from the final assistant text output (checking `stopReason`,
  stripping optional fences) while staying compatible with legacy `structured`.
- **UB-024 (architecture-immune changes)**: compaction policy, agent factory /
  request-finish events, removed exports, package and service-graph deltas do
  not affect the plugin; theme tokens verified against `dsh-v0.4.0-alpha.1`.
This entry is a pre-release marker to be rewritten when `main` cuts the next release.

## [0.431.0] - 2026-12-18

### Changed

- **dsh 0.3.0 adaptation (baseline lock 0.3.0-rc.4)**: `DSH-BASELINE.md` now
  locks upstream `dsh-v0.3.0-rc.4` (`22a53e17f6b4c38096bfa655da76c46f2f9887b3`);
  the locally installed desktop app `0.3.0-rc.2` is recorded as the verified
  runtime floor. `engines.dsh` is raised to `>=0.3.0-rc.2` (still a lower bound;
  DSH's compatibility check enables `includePrerelease`, so rc.2 and rc.4 both
  satisfy it).
- **React 19.3.1 alignment**: host 0.3.0 serves React from the `immediately`
  `dsh-client-ui-react` row (`lib/client.react*.js`) instead of embedding it in
  `dsh-web-frontend`. Dev dependencies move to `react`/`react-dom` `^19.3.1`,
  and `test/react-parity.test.js` reads the host version from the ui-react
  chunks (falling back to the legacy web-frontend bundle scan for old hosts).
- **Two-branch model**: only `main` (stable adaptation, default branch) and
  `develop` (development adaptation) are kept; `upstream-mirror`, `release/vX.Y`
  and the legacy `main` line are retired. `scripts/verify-branches.mjs` now
  checks two branches and compares the `engines.dsh` lower bound with
  prerelease-aware version keys; `scripts/upstream-diff.mjs` defaults to
  `upstream/master`; CI and docs (`docs/upstream-sync.md`, `DSH-BASELINE.md`)
  follow the two-branch model.
- **Contract re-audit against `dsh-v0.3.0-rc.4`**: `ctx.tools.register(tool)`,
  `ctx.subagents.startActivation`, `ctx.fs`, `ctx.workingDirectory`, client
  `ctx.slots.register/inject`, `ctx.remote.workspaceFiles`,
  `ctx.uiWorkspace.startSession`, `ctx.workspaces`, and the `dsh` manifest fields
  keep compatible signatures; theme tokens pass both asar and
  `--git-ref dsh-v0.3.0-rc.4` checks.
- `test/dual-branch.test.js` pins the historical `dsh-v0.2.2-rc.5 → upstream/master`
  diff with explicit refs; `test/verify-host-tokens.test.js` checks the locked tag.

## [0.430.0] - 2026-12-10

### Added

- **Call-graph recall: factory return annotations + cross-file factory
  tables (parser v105)**: two gaps closed in one pass. (1) The annotation
  gap: `get_event_bus() -> EventBus` returns a module-level singleton
  (`return _bus`) — the body-construction scan never sees a `return Class()`
  form, so the factory table missed it and `bus.clear(...)` stayed
  ambiguous. Return annotations (`-> ClassName` / `-> ClassName | None`)
  are now scanned alongside body constructions. (2) The cross-file gap:
  the factory table was keyed by the *defining* file, but `factoryTypeFor`
  looked it up by the *call-site* file — a factory in `event_bus.py` was
  invisible to call sites in `scripts/tools/`. A global factory table
  (name → union of return classes; conflicting returns across files stay
  unresolved) now backs the per-file table. Quantified (diag:calls,
  v104 → v105; calls/unresolved/ambiguous/external): AITester
  31,086/356/3,085/58,191 → **31,107**/**356**/**3,085**/58,191 —
  **+21 true edges** (`bus.clear/stats(...)` through `get_event_bus`,
  `agent._call_llm(...)` through annotated factories); skillspector
  5,320/112/126/8,267 → **5,320**/112/**126**/8,267 — unchanged. Index
  fields unchanged; parser v105, rebuild required for effect.
- `test/callgraph.test.js` (+1, v105): a cross-file factory with a
  return annotation narrows receiver calls to the class's methods.

## [0.429.0] - 2026-12-10

### Added

- **Receiver inference: unresolvable exact-scope records fall back to full
  scope (parser v104)**: when the call site's own scope held a `gen` record
  whose producer was an unregistered factory (`_real_gen_with_mocked_llm` —
  function body without `return Class(...)`), `inferredReceiverType` aborted
  conservatively instead of consulting the other scopes' records — so
  `gen.generate(...)` inside per-test setups stayed ambiguous even though
  sibling methods bound `gen = GeneratorAgent(...)`. The exact/closure record
  is now only a first attempt; an unresolvable one falls through to the
  full-scope scan (which, with an owner, skips unresolvable records).
  Quantified (diag:calls, v103 → v104; calls/unresolved/ambiguous/external):
  AITester 31,059/356/3,133/58,191 → **31,086**/**356**/**3,106**/58,191 —
  **+27 true edges, −27 ambiguous** (per-test-setup receiver calls:
  `gen.generate(...)` in test_generator_pure_logic.py, 10 edges now resolve);
  skillspector 5,319/112/128/8,267 → **5,320**/112/**127**/8,267 —
  **+1 true edge**. Index fields unchanged; parser v104, rebuild required
  for effect.
- `test/callgraph.test.js` (+1, v104): an unresolvable exact-scope record
  falls back to the resolvable record in another scope.

## [0.428.0] - 2026-12-10

### Added

- **Call-graph recall: factory return types narrow receiver/root inference
  (parser v103)**: `gen = _mk_generator()` (producer is the bare factory
  function name) followed by `gen.generate(...)` had no type evidence — the
  producer chain names a function, not a class, so both inference paths fell
  back to the full-scope scan (which aborts on multi-class files). The
  function body `return GeneratorAgent(...)` is now scanned at index time
  (`extractFactoryReturns`), and `factoryTypeFor` resolves the factory's
  return class when the producer is a bare name. Quantified (diag:calls,
  v102 → v103; calls/unresolved/ambiguous/external): AITester
  30,966/356/3,226/58,191 → **31,059**/**356**/**3,133**/58,191 —
  **+93 true edges, −93 ambiguous** (factory-mediated receiver calls:
  `gen.generate(...)`, `agent._call_llm(...)` through `_mk_generator` /
  `_get_agent`); skillspector 5,316/112/131/8,267 → **5,319**/112/**128**/
  8,267 — **+3 true edges**. Index fields unchanged; parser v103, rebuild
  required for effect.
- `test/callgraph.test.js` (+1, v103): a factory's return class narrows
  receiver calls to the class's methods.

## [0.427.0] - 2026-12-10

### Added

- **Call-graph recall: pure module imports bind the local name to the
  module object (parser v102)**: `import config` (Python, no `as` alias,
  empty `imported`) and `import config from './m'` (JS default) bound the
  local name to the whole module object, but neither `collectEdgeSymbols`
  (named imports only) nor `collectModuleAliasBindings` (dotted aliases only)
  registered the binding — `config.LLMConfig(...)` receiver calls had no
  import binding, so constructor attribution stayed unresolved. The edge now
  carries `moduleLocal` (`pureModuleLocalName`), `buildImportBindings`
  registers it as a module-object binding, and receiver constructor calls
  narrow to the class declared in the bound file. Quantified (diag:calls,
  v101 → v102; calls/unresolved/ambiguous/external): AITester
  30,964/358/3,226/58,191 → **30,966**/**356**/**3,226**/58,191 —
  **+2 true edges, −2 unresolved** (`config.LLMConfig(...)` in
  test_base_agent_pure_logic.py, 6 edges now resolve); skillspector
  unchanged. Index fields unchanged; parser v102, rebuild required for
  effect.
- `test/callgraph.test.js` (+1, v102): a pure module import's local name
  narrows receiver constructor calls to the module file's class.

## [0.426.0] - 2026-12-10

### Added

- **Type evidence: `new ClassName(...)` producers now count for receiver/root
  inference (parser v101)**: `inferOne` rejected any producer chain with the
  `ctor` flag (`x = new Class(...)`) — but stripping `new ` yields the class
  name, which is exactly the type evidence needed (`collector = new
  InferenceUsageCollector(...)` → `collector.snapshot(...)`). The rejection
  was an over-guard inherited from the reference-chain path (where call
  results must not be mistaken for references). Both receiver and
  reference-root inference now accept `new Class(...)` producers. Quantified
  (diag:calls, v100 → v101; calls/unresolved/ambiguous/external):
  AITester 30,964/358/3,226/58,191 → **30,964**/358/3,226/58,191 and
  skillspector 5,316/112/131/8,267 → **5,316**/112/131/8,267 — zero delta
  (both corpora's `new Class(...)` bindings route through intermediate
  variables); the capability is covered by a unit test. Index fields unchanged;
  parser v101, rebuild required for effect.
- `test/callgraph.test.js` (+1, v101): a `new ClassName(...)` producer
  narrows the receiver to the class's methods.

## [0.425.0] - 2026-12-10

### Added

- **Fix: long multi-line signatures no longer truncate the method body
  (parser v100)**: `pythonHeaderEnd`'s bracket-balance scan capped at 40 lines —
  signatures with dense per-parameter comments (real-world `generate` in
  generator.py spans 80+ lines) never closed within the cap, so the header
  scanner returned the def line itself and `pythonBlockEnd` treated the
  signature's closing-paren line (same indent as the def) as the block end,
  truncating the method body (measured: `generate` 251–329 instead of 251–450).
  Every call site inside the truncated tail lost its owner, so self-receiver
  narrowing and closure-chain inference silently missed them. The cap is now
  200 lines. Quantified (diag:calls, v99 → v100; calls/unresolved/ambiguous/
  external): AITester 30,960/358/3,230/58,191 → **30,964**/**358**/**3,226**/
  58,191 — **+4 true edges, −4 ambiguous** (11 inherited-method edges in
  generator.py now resolve, up from 4); skillspector unchanged. Index fields
  unchanged; parser v100, rebuild required for effect.
- `test/symbols.test.js` (+1, v100): a 45-line commented signature's method
  range spans the closing paren instead of ending at it.

## [0.424.0] - 2026-12-10

### Added

- **Call-graph recall: receiver narrowing ascends the inferred type's
  inheritance chain (parser v99)**: `agent._extract_python_code(...)` where
  `agent: GeneratorAgent` (inheriting `BaseAgent`) had its method declared on
  the *base* class — narrowing matched only `candidate.parent === receiverType`
  and returned the full candidate pool, so the call fell into ambiguity. The
  narrowing now ascends the inferred type's inheritance chain (`inheritance-
  Ancestors`): base-class methods are valid targets for subclass instances.
  Quantified (diag:calls, v98 → v99; calls/unresolved/ambiguous/external):
  AITester 30,952/358/3,238/58,191 → **30,960**/**358**/**3,230**/58,191 —
  **+8 true edges, −8 ambiguous** (inherited-method receivers:
  `agent._extract_python_code()`, `agent._call_llm()`); skillspector
  unchanged. Index fields unchanged; parser v99, rebuild required for
  effect.
- `test/callgraph.test.js` (+1, v99): receiver narrowing ascends to the
  base class's method for a subclass-typed receiver.

## [0.423.0] - 2026-12-10

### Added

- **Call-graph recall: receiver-path scope/closure inference (parser
  v98)**: `agent._call_llm(...)` where `agent` is a function parameter
  bound in an outer function (`agent = BaseAgent(...)` in `run_task`,
  called from `_generate_tests`) had no type evidence — the receiver path's
  `inferredReceiverType` only used `receiverOriginFor`'s three-layer scope
  lookup, while the reference-chain path (v97) already had scope-priority →
  closure-chain → full-scope fallback. The receiver path now shares the same
  three-tier lookup (`originRecordForDynamicName` + `fullScopeInference`).
  Quantified (diag:calls, v97 → v98; calls/unresolved/ambiguous/external):
  AITester 30,917/358/3,274/58,191 → **30,952**/**358**/**3,238**/58,191
  — **+35 true edges, −36 ambiguous** (receiver calls through parameters
  bound in outer scopes); skillspector 5,289/112/159/8,267 → **5,316**/
  **112**/**131**/8,267 — **+27 true edges, −28 ambiguous**. Largest single
  recall gain of nine parser rounds. Index fields unchanged; parser v98,
  rebuild required for effect.
- `test/callgraph.test.js` (+1, v98): receiver-path closure-chain
  attribution for parameter-bound receivers.

## [0.422.0] - 2026-12-10

### Added

- **Reference attribution: closure-chain root inference for spy patterns
  (parser v97)**: `original_build = analyzer.build_prompt` where the
  reference is assigned in an *outer* test method (`test_kwargs_passed_
  to_build_prompt`) but called from a nested spy function (`_spy_build`)
  stayed unresolved — v96's scope-prioritized scan only checked the call
  site's own scope, and the binding lives one level up the closure chain.
  The walk now ascends the lexical parent chain from the call site's scope
  (`closureChainInference`, cycle-guarded like v91) until it finds the
  scope that binds the root name; only when the chain misses does it fall
  back to the full-scope scan. Quantified (diag:calls, v96 → v97;
  calls/unresolved/ambiguous/external): AITester 30,916/358/3,274/58,191
  → **30,917**/**358**/**3,274**/58,191 and skillspector 5,288/112/159/8,267
  → **5,289**/**112**/**159**/8,267 — **+2 true edges** (the spy-pattern
  reference sites in both corpora); both corpora's spy sites now resolve.
  Index fields unchanged; parser v97, rebuild required for effect.
- `test/callgraph.test.js` (+1, v97): closure-chain ascent attributes the
  spy-pattern reference to the outer scope's binding.

## [0.421.0] - 2026-12-10

### Added

- **Reference attribution: scope-prioritized root type inference for
  multi-class root bindings (parser v96)**: `original = transformer.transform`
  where `transformer` is bound to *different classes in different test
  methods* (`test_a` → RemoveNotTransformer, `test_b` → RaiseTransformer)
  stayed unresolved — v92's cross-scope scan required ALL records to infer
  the same class, so any sibling binding to another class aborted the whole
  attribution. The call site's own scope is now scanned first: a record in
  the call-site scope (owner match) that resolves to a class narrows
  immediately; only when that scope has no record does the scan fall back
  to the full-scope v92 semantics (spy patterns where the reference is
  assigned in an outer function). Quantified (diag:calls, v95 → v96;
  calls/unresolved/ambiguous/external): AITester 30,915/359/3,274/58,191
  → **30,916**/**359**/**3,274**/58,191 — **+1 true edge**; skillspector
  unchanged. Index fields unchanged; parser v96, rebuild required for
  effect.
- `test/callgraph.test.js` (+1, v96): same-root multi-class bindings narrow
  per the call-site scope; sibling-scope closures stay honestly unresolved.

## [0.420.0] - 2026-12-10

### Added

- **Multi-line function signatures: parameter annotations and names now
  span the closing paren (parser v95)**: `def check(\n    state:
  AITesterState,\n)` had its parameter list truncated at the start line
  (empty `()` capture group) — annotations and names on subsequent lines
  before the closing paren were silently dropped. `joinMultilineSignature`
  now joins lines from the signature start to the closing-paren line
  (same shape as `joinParenImportNames`), feeding both
  `collectScopeParamTypes` (v94 receiver narrowing) and
  `collectScopeParameters` (shadow-guard table). Quantified
  (diag:calls, v94 → v95; calls/unresolved/ambiguous/external):
  AITester 30,913/359/3,276/58,191 → **30,915**/**359**/**3,274**/58,191
  — **+2 true edges, −2 ambiguous** (multi-line signatures' annotated
  parameters); skillspector unchanged. Index fields unchanged; parser v95,
  rebuild required for effect.
- `test/callgraph.test.js` (+3, v95): multi-line signature parameter
  type annotations extracted; narrowing through annotated multi-line
  parameters; shadow-guard table covers multi-line parameter names.

## [0.419.0] - 2026-12-10

### Added

- **Call-graph recall: parameter type annotations narrow receiver calls
  (parser v94)**: `def check(state: AITesterState)` followed by
  `state.get_metrics(...)` had no type evidence — `extractReceiverTypes`
  only recognized assignment/annotation forms ending in `=`/`;`, and a
  bare function parameter carried no receiverType, so receiver calls on
  annotated parameters fell into the pool of all same-named functions
  (ambiguous). Function/method signatures' parameter type annotations
  (`agent: ExecutorAgent`) are now extracted per scope
  (`collectScopeParamTypes`, keyed by scope name so same-named params
  with different types in sibling functions stay isolated) and
  `siteForNarrowing` narrows receiver candidates to the annotated
  class's same-named methods. Quantified (diag:calls, v93 → v94;
  calls/unresolved/ambiguous/external): AITester 30,912/359/3,277/58,191
  → **30,913**/**359**/**3,276**/58,191 and skillspector 5,286/113/160/8,267
  → **5,287**/**113**/**159**/8,267 — **+2 true edges, −2 ambiguous**
  (`state.get_metrics()`, `collector.record_usage()` through annotated
  parameters; 86 annotated functions verified resolved). Index fields
  unchanged; parser v94, rebuild required for effect.
- `test/callgraph.test.js` (+3, v94): annotated parameter narrows to
  the class method; sibling scopes with same param name narrow per their
  own types; non-repository parameter types stay unresolved (regression
  guard).

## [0.418.0] - 2026-12-10

### Added

- **Call-graph recall: dynamic import-literal receivers attribute through the
  module binding (parser v93)**: `tr = importlib.import_module("src.x.y")`
  followed by `tr.fn(...)` / `tr.Class(...)` / `fn = gen.normalize_key` +
  bare calls had no evidence — the string-literal argument vanishes under
  source masking (both the origin extraction and the module path are
  unavailable from masked text). The dynamic-import binding is now extracted
  from the *raw* text (`extractDynamicModuleBindings`), its origin record's
  producer carries the module dotted path, `buildModuleDottedMap` maps dotted
  paths to repo files (all package suffixes), and `dynamicModuleCandidates`
  attributes receiver calls and reference chains to the module file's
  top-level definitions (including classes declared in the module file).
  Guards: dotted paths not mapping to a repo file stay unresolved. The
  same resolution feeds the v78 reference chain (`key = gen.normalize_key`).
  Quantified (diag:calls, v92 → v93; calls/unresolved/ambiguous/external):
  AITester 30,896/372/3,280/58,191 → **30,912**/**359**/**3,277**/58,191
  — **+16 true edges, −13 unresolved, −3 ambiguous** (dynamic-import
  receivers: `tr.reset_trace_file_locks()`, `gen.normalize_example_key`
  reference chains, …, sampled and verified); skillspector unchanged.
  Index fields unchanged; parser v93, rebuild required for effect.
- `test/callgraph.test.js` (+3, v93): dynamic-import receiver attribution
  (function + class in module file); reference chain through a dynamic
  import instance; non-repo dotted paths stay unresolved (regression guard).

## [0.417.0] - 2026-12-10

### Added

- **Reference attribution: instance-attribute chains infer the root's type
  class (parser v92)**: `original_build = analyzer.build_prompt` where
  `analyzer = LLMAnalyzerBase(...)` (spy-wrap pattern: the reference is
  assigned in one scope, called from a nested spy function) had no
  attribution — the two-segment chain root `analyzer` is an instance,
  not a class, so `classMethodCandidates` missed and `moduleMemberCandidates`
  found nothing. `referenceTargetCandidates` now infers the root's type
  class by cross-scanning the root name's origin records (producer chains
  naming a repository class = the constructed instance's type) and
  attributes to that class's same-named methods. Guards: the root name
  bound to different classes in different scopes (multi-class files) stay
  unresolved — no unique evidence. Quantified (diag:calls, v91 → v92;
  calls/unresolved/ambiguous/external): AITester 30,896/372/3,280/58,191
  → **30,896**/372/3,280/58,191 and skillspector 5,286/113/160/8,267 →
  **5,286**/113/160/8,267 — zero delta (both corpora bind the spy pattern's
  root to multiple classes); the capability is covered by unit tests for
  single-class-instance files. Index fields unchanged; parser v92, rebuild
  required for effect.
- `test/callgraph.test.js` (+2, v92): instance-attribute chain attributes
  to the inferred class method (single-class binding); multi-class root
  bindings stay unresolved (regression guard).

## [0.416.0] - 2026-12-10

### Added

- **Call-graph recall: cross-file module-top-level alias resolution
  (`alias = original`, parser v90)**: `_m1_metrics.py`'s
  `_suite_has_effective_pass = suite_has_effective_pass` (module-top-level
  alias assignment) followed by callers doing
  `from m1 import _suite_has_effective_pass` + bare calls had no evidence —
  the import binding stopped at m1.py, and the alias assignment only fed
  the reference-origin path (which never fires without a local assignment).
  `bareReferenceCandidates` now resolves through the binding file's
  module-top-level alias (`alias = original`, origin record with a bare
  identifier producer) to the original's definitions, with a depth cap
  against cyclic aliases; `widenCandidatesByBinding` gains the same
  fallback for callers that only import the alias. Quantified
  (diag:calls, v89 → v90; calls/unresolved/ambiguous/external):
  AITester 30,882/386/3,280/58,191 → **30,896**/**372**/**3,280**/58,191
  — **+14 true edges** (16 `_suite_has_effective_pass` sites →
  pytest_output.py, sampled and verified); skillspector unchanged. Index
  fields unchanged; parser v90, rebuild required for effect.
- **Fix: closure parent-chain infinite oscillation (parser v91)**:
  `closureSourceForName`'s lexical parent walk had lost its cycle defense
  in the v86 rewrite — object-literal method scopes whose line ranges
  mutually contain each other (`writeText`/`readText` in
  test/util-edges.test.js) made the walk oscillate forever, hanging
  index builds on any corpus containing such a file. A `visited` set
  now terminates the walk; `emitClosureOrigins`'s same-name handling is
  also extracted into `emitClosureForSameName` (max complexity 16 →
  14, clearing debt that the hang had kept hidden behind a stale index).
  Quantified: the hanging file now indexes in ~40 ms; behavior unchanged
  for all non-oscillating corpora (the v86 same-name closure tests pass).
- `test/callgraph.test.js` (+4, v90/v91): cross-file alias resolution
  (m1-internal and caller attribution); cyclic alias chains terminate;
  oscillating scope ranges terminate; single-instance closure behavior
  unchanged.

## [0.415.0] - 2026-12-09

### Added

- **Import edge fix: a trailing comment on the parenthesized import head
  line no longer drops the first symbol (parser v89)**: multi-line
  parenthesized from-imports (`from x import (\n a,\n b,\n)`) are joined
  since v77, but when the head line carries a trailing comment — the
  extremely common `# noqa: E402` lint exemption directly after the
  opening paren — the comment text glued onto the first symbol name
  (`# noqa: E402 check_postcondition_consistency`), and the `#`-prefix
  check dropped the whole first symbol. The import edge then missed that
  symbol, so calls through its binding stayed unresolved (AITester's
  smt_witness_batch.py: `solver = check_postcondition_consistency` +
  `solver(...)` → unresolved, plus 14 sibling sites). The comment is now
  stripped from the head segment before joining. Quantified
  (diag:calls, v88 → v89; calls/unresolved/ambiguous/external):
  AITester 30,867/392/3,289/58,191 → **30,882**/**386**/**3,280**/58,191
  — **+15 true edges, −6 unresolved, −9 ambiguous** (all through restored
  import bindings); skillspector unchanged. Index fields unchanged;
  parser v89, rebuild required for effect.
- `test/deps.test.js` (+1, v89): head-line comment form keeps the first
  symbol (`from src.specs.spec_smt import (  # noqa: E402`).

## [0.414.0] - 2026-12-09

### Added

- **Call-graph recall: receiver type inference for constructed receivers
  (parser v88)**: `analyzer = GapFillAnalyzer(...)` followed by
  `analyzer.parse_response(...)` had no type evidence — the origin
  record's producer is the constructor call `GapFillAnalyzer`, and
  `narrowByParent` only consumed an *annotated* `receiverType`, so
  receiver calls on constructed objects fell into the pool of all
  same-named methods (ambiguous; AITester's oracle_quality_replay
  alone had 460). Now the origin's producer chain that names a
  repository class infers `receiverType` for the receiver — candidates
  narrow to that class's same-named methods (the inheritance chain's
  nearest concrete class wins, matching the v57 annotated-type
  semantics). Producers that are not repository class names
  (`re.compile`, call results) infer nothing. Quantified (diag:calls,
  v87 → v88; calls/unresolved/ambiguous/external): AITester
  30,645/392/3,511/58,191 → **30,867**/**392**/**3,289**/58,191 —
  **+222 true edges, −222 ambiguous** (constructed receivers:
  `manager.get_status()`, `analyzer.parse_response()`, …); skillspector
  5,217/113/229/8,267 → **5,286**/**113**/**160**/8,267 — **+69 true
  edges, −69 ambiguous**. Largest single recall gain of the iteration
  campaign. Index fields unchanged; parser v88, rebuild required for
  effect.
- `test/callgraph.test.js` (+4, v88): constructed-receiver inference
  attributes to the class method; non-class producers infer nothing;
  narrowing picks the nearest concrete class on the inheritance chain;
  end-to-end through `buildIndex`.

## [0.413.0] - 2026-12-09

### Added

- **Call-graph recall: three-segment pure reference chains attribute
  (`mod.Class.method`, parser v87)**: `original_execute =
  exec_mod.ExecutorAgent.execute` (import-alias module binding →
  class → method, the monkey-patch save/restore pattern) followed by
  `original_execute(...)` stayed unresolved — reference attribution
  capped at two-segment chains (`Class.method` / `mod.fn`), and three
  or more segments had no per-segment evidence. Now a three-segment
  chain attributes when the root resolves through a unique import
  binding to a repo file and the middle segment is a class declared
  *in that file* — candidates narrow to same-named methods of the
  class in the bound file. Guards: multi-source bindings, classes
  not declared in the bound file (package representative vs defining
  file), and missing methods all stay unresolved. Four-or-more
  segments and nested classes (`Class.Inner.method`) remain
  evidence-free. Quantified (diag:calls, v86 → v87; calls/unresolved/
  ambiguous/external): AITester 30,643/394/3,511/58,191 → **30,645**/
  **392**/3,511/58,191 — **+2 true edges** (run_b8_injection.py's
  monkey-patch save/restore sites → executor.py's ExecutorAgent.execute,
  sampled and verified); skillspector unchanged. Index fields unchanged;
  parser v87, rebuild required for effect.
- `test/callgraph.test.js` (+3, v87): three-segment chain attributes
  to the class method in the bound file; conservative guards (multi-source
  binding / class not in bound file / missing method); end-to-end through
  `buildIndex`.

## [0.412.0] - 2026-12-09

### Added

- **Call-graph recall: closure capture for same-named nested functions
  (parser v86)**: skillspector's monkey-patch pattern
  `orig_init = LLMAnalyzerBase.__init__` + a nested `_patched_init`
  defined *separately inside each test method* had its calls unresolved —
  closure capture required the inner scope name to be unique in the file,
  and `_patched_init` recurs in every test method, so the whole family
  was skipped. The two closures are safe to merge when every instance
  resolves the same producer chain for the captured name (the attribution
  target is determined by the producer, not by the enclosing method or
  binding line); instances with differing or unresolvable sources stay
  skipped. Quantified (diag:calls, v85 → v86; calls/unresolved/ambiguous/
  external): skillspector 5,195/137/229/8,265 → **5,217**/**113**/229/
  8,267 — **+22 true edges** (22 monkey-patch sites → LLMAnalyzerBase.
  __init__ in llm_analyzer_base.py, sampled and verified), the largest
  skillspector delta in six parser rounds; AITester 30,643/394/3,511/
  58,191 → **30,643**/**394**/3,511/58,191 (+2 edges from its own
  same-name closures). Index fields unchanged; parser v86, rebuild
  required for effect.
- `test/callgraph.test.js` (+3, v86): same-name nested closures carry
  when sibling bindings agree; differing sibling bindings stay skipped;
  bare calls through the carried closure attribute.

## [0.411.0] - 2026-12-09

### Added

- **Call-graph recall: class-name receivers attribute through cross-file
  class-attribute bindings (parser v85)**: `ExecutorAgent._extract_x(...)`
  (tests calling a class's staticmethod-bound attribute from another file)
  had no evidence — v84 recorded the class-attribute origin
  (`ExecutorAgent._extract_x = staticmethod(fn)`) in the *declaring*
  file's origin table, but the reference attribution only looked up the
  *calling* file's table, so the call stayed unresolved. The receiver
  being a repository class name now locates the declaring file via the
  caller's import binding (multi-file class declarations give no
  evidence) and looks up the class-attribute record there, attributing
  through the v78 reference rules with the declaring file's bindings.
  Also, class-attribute bindings are definitional (the referenced `fn`
  is visible module-wide) — they now record even in files with no call
  sites, which the call-site-scoped origin extraction previously skipped
  entirely. Quantified (diag:calls, v84 → v85; calls/unresolved/ambiguous/
  external): AITester 30,613/426/3,511/58,189 → **30,643**/**396**/
  3,511/58,189 — **+30 true edges** (tests → executor_imports/
  executor_output/executor_runtime staticmethod targets, executor_modes
  internals), the largest corpus delta in five parser rounds; skillspector
  unchanged. Index fields unchanged; parser v85, rebuild required for
  effect.
- `test/callgraph.test.js` (+4, v85): class-name receiver attributes
  cross-file; multi-file class declarations stay unresolved (regression
  guard); constructor calls unaffected; end-to-end through `buildIndex`.
- **Architecture debt paydown (×2)**: v85's class-name branch pushed
  `applyReferenceOriginCandidates` to complexity 15 and the wanted-scope
  exemption pushed `collectScopeBindings` to 15 — the architecture gate's
  baseline ratchet flags any new high-complexity function. Both branches
  are now extracted (`classReceiverReferenceOrigin`, `wantedAllows`),
  bringing max complexity back to 14 with zero high-complexity functions;
  behavior is unchanged (the v85 test suite pins it).

## [0.410.0] - 2026-12-09

### Added

- **Call-graph recall: module-level class-attribute bindings attribute
  `self.attr(...)` calls (parser v84)**: AITester's executor pattern
  `ExecutorAgent._execute_docker = execute_docker` (module-bottom
  runtime class-attribute assignment) followed by `self._execute_docker(...)`
  had no evidence — `self.` attribute assignments only recorded origins
  inside methods (owner = the enclosing class), so a module-bottom
  `Class.attr = fn` binding never entered `receiverOrigins`, and the call
  fell back to name matching (unresolved, since `_execute_docker` has no
  definition of its own). The binding now records an origin with owner =
  the assigned class, `lookupOrigin`'s class-layer query hits it from any
  method of that class, and the v80 self-reference branch attributes
  `self.attr(...)` through the v78 reference rules. `X.attr =
  staticmethod(fn)` / `classmethod(fn)` wrappers unwrap to the argument
  (the real reference); targets not visible in the binding's file stay
  unresolved (conservative, same as bare-identifier references).
  `self.x: T = …` annotated attribute assignments also record origins
  now (the colon previously broke the regex). Quantified (diag:calls,
  v83 → v84; calls/unresolved/ambiguous/external): AITester
  30,611/428/3,511/58,189 → **30,613**/**426**/3,511/58,189 — **+2
  true edges** (`_execute_docker`/`_execute_sandboxed` → executor_modes),
  the first non-zero corpus delta in four parser rounds; skillspector
  unchanged. Index fields unchanged; parser v84, rebuild required for
  effect.
- `test/callgraph.test.js` (+5, v84): module-level class-attribute
  origins (owner = class, `ref` for plain references, staticmethod
  unwrap); `self.attr(...)` attributes cross-file; invisible wrapper
  targets stay unresolved; annotated `self.x: T = …` records origins;
  end-to-end through `buildIndex` (executor.py shape).
- **Architecture debt paydown**: `parseBindings` (v84's class-attribute
  branch) had pushed the function to cyclomatic complexity 17 — the
  architecture gate's baseline ratchet flags any new high-complexity
  function. The Python and JS family bindings are now extracted into
  `pythonBindings` / `jsBindings` helpers (the class-attribute binding
  into a shared `classAttrBinding`), bringing max complexity back to 14
  with zero high-complexity functions; behavior is unchanged (the v84
  test suite pins it).

## [0.409.0] - 2026-12-09

### Added

- **Call-graph recall: `export * as ns` reexports resolve namespace
  bindings to the real module (parser v83)**: a barrel's
  `export * as ns from './impl'` exported a namespace object named `ns`,
  but the reexport edge carried no symbols (`reexportEdgeNames` returns
  null for empty symbols), so the reexport maps never recorded it and a
  consumer's `import { ns } from './barrel'` binding stopped at the
  barrel — `ns.fn()` found no module-level `fn` there (unresolved), or
  fell into the pool of all same-named definitions. The namespace name
  now rides on the export-from edge (`edges[].namespace`, v82's carrier),
  `buildReexportMaps` registers it in a dedicated `namespaces` table,
  and `resolveReexportOrigins` resolves `ns` to the real module file —
  `addImportBinding`'s existing unique-origin extension then carries the
  consumer's binding through to `impl.js`, where the v79 module branch
  attributes `ns.fn()` to the module-level definition. Multi-source
  namespace reexports (two `export * as ns from` targets) stay
  ambiguous — no unique evidence, no edge. Quantified (diag:calls,
  v82 → v83; calls/unresolved/ambiguous/external): AITester
  30,611/428/3,511/58,189 → **30,611**/428/**3,511**/58,189 and
  skillspector 5,195/137/229/8,265 → **5,195**/137/**229**/8,265 —
  zero delta (neither corpus uses `export * as ns`); recall gain is
  covered by the new tests, including an end-to-end case through the
  real `buildIndex` pipeline. Index fields unchanged; parser v83,
  rebuild required for effect.
- `test/callgraph.test.js` (+4, v83): `resolveReexportOrigins` resolves
  the namespace reexport (and multi-source ambiguity); consumer binding
  extends to the real module; `ns.fn()` attributes to the module
  function; multi-source stays ambiguous (regression guard);
  end-to-end through `buildIndex`.

## [0.408.0] - 2026-12-09

### Added

- **Call-graph recall: `import * as ns` namespace bindings narrow receiver
  calls (parser v82)**: `import * as ns from './impl'` followed by
  `ns.fn(...)` had no usable evidence for repo-local targets —
  `imports[].namespace` (v53) only fed the external proof (node:
  protocol modules), so a relative namespace import produced no binding
  and `ns.fn()` fell into the pool of all same-named definitions
  (ambiguous) or stayed unresolved. `edges[].namespace` now rides on
  the dependency edge, `buildImportBindings` registers the namespace
  name as a module-object binding (ns → bound file), and the v79
  module branch narrows `ns.fn()` to module-level definitions in the
  bound file while receiverScope limits `ns.Foo()` constructor calls
  to it. Multi-file namespace bindings (barrels) stay conservative —
  no unique evidence, no narrowing. Quantified (diag:calls, v81 → v82;
  calls/unresolved/ambiguous/external): AITester 30,611/428/3,511/58,189
  → **30,611**/428/**3,511**/58,189 and skillspector 5,195/137/229/8,265
  → **5,195**/137/**229**/8,265 — zero delta (neither corpus uses relative
  namespace imports); recall gain is covered by the new tests, including
  an end-to-end case through the real `buildIndex` pipeline. Index
  fields unchanged; parser v82, rebuild required for effect.
- `test/callgraph.test.js` (+5, v82): namespace binding; `ns.fn()`
  attributes to the module function; `ns.Foo()` constructor limits to
  the bound file; multi-file namespace bindings stay unresolved
  (regression guard); end-to-end through `buildIndex`.
- **Architecture debt paydown**: `applyReferenceOriginCandidates`
  (v80's self-attribute branch) had pushed the function to cyclomatic
  complexity 17 — the architecture gate's baseline ratchet flags any
  new high-complexity function, and the v80 verification read a stale
  cached index so the regression went unnoticed. The shared attribution
  core is now extracted into `attributeViaReferenceOrigin` (both the
  bare and self paths delegate), bringing max complexity back to 14
  with zero high-complexity functions; behavior is unchanged (the
  v80 test suite pins it).

## [0.407.0] - 2026-12-09

### Added

- **Call-graph recall: single-segment module aliases bind (`import impl as
  mod`, parser v81)**: `import impl as mod` followed by `mod.fn(...)` had no
  usable evidence — `collectModuleAliasBindings` only registered *dotted*
  import-as edges (`alias.from` containing a dot), so a single-segment module
  alias produced no binding and `mod.fn()` fell into the pool of all
  same-named definitions (ambiguous) or stayed unresolved. Now any import-as
  edge with **empty `symbols`** registers the alias as a module-object
  binding — single-segment (`import impl as mod`), dotted (`import pkg.mod
  as pm`, v69) and the symmetric Dart `import 'm.dart' as p` / Rust
  `use m as p` forms alike; receiver calls narrow to module-level
  definitions in the bound file (v79 module branch) and constructor calls
  limit to the bound file (receiverScope). Named-symbol aliases (edges
  carrying `symbols`: Kotlin `import Foo as Bar`, PHP `use User as U`, Go
  `import f "pkg"`) keep the named-symbol path via `collectEdgeSymbols`
  and never enter module-alias narrowing — empty `symbols` is the
  discriminator, not the dotted shape. Quantified (diag:calls, v80 → v81;
  calls/unresolved/ambiguous/external): AITester 30,611/428/3,511/58,189 →
  **30,611**/428/**3,511**/58,189 and skillspector 5,195/137/229/8,265 →
  **5,195**/137/**229**/8,265 — zero delta (the corpora's 4,902 single-segment
  import-as sites are external packages like `numpy as np`, which produce no
  repo edges); recall gain is covered by the new tests, including an
  end-to-end case through the real `buildIndex` pipeline. Index fields
  unchanged; parser v81, rebuild required for effect.
- `test/callgraph-import-module-alias.test.js` (+5, v81): single-segment
  alias binding; `mod.fn()` attributes to the module function; `mod.Foo()`
  constructor limits to the bound file; named-symbol alias keeps the named
  path (regression guard); end-to-end through `buildIndex`.

## [0.406.0] - 2026-12-09

### Added

- **Call-graph recall: self/this/cls attribute calls through pure reference
  bindings attribute to the referenced callee (parser v80)**: after
  `self.handler = mod.fn`, `self.handler(...)` calls the referenced function
  itself — the attribute binding record (owner = the class) already carried a
  pure-reference `ref` marker since v78, but the reference-origin attribution
  only handled bare calls, so the site fell back to name matching (unresolved,
  or claimed by an unrelated same-named function). Calls whose receiver is
  self/this/cls now look up the attribute name's pure-reference origin by
  call-site scope (method-local binding, then the class's attribute record,
  then module top level) and attribute via the v78 three-target rules (class
  method in the class's declaring files / module member via a unique import
  binding / bare identifier), with the multi-binding "every producer must
  resolve, union replaces the pool, incomplete evidence abandons attribution"
  semantics. Conservative guards: call results (no `ref`) and nested attribute
  chains (`self.a.b.handler`, receiver is the middle segment) keep the
  original behavior; `cls.x = …` attribute assignments now record origins
  symmetrically with `self.x`; attribute names enter the origin-extraction
  scope for self/this/cls receivers. Quantified (diag:calls, v79 → v80;
  calls/unresolved/ambiguous/external): AITester 30,611/428/3,511/58,189 →
  **30,611**/428/**3,511**/58,189 and skillspector 5,195/137/229/8,265 →
  **5,195**/137/**229**/8,265 — zero delta on the two real corpora (the
  pattern has no samples there; recall gain is covered by the new tests,
  including an end-to-end case through the real `buildIndex` pipeline).
  Index fields unchanged; parser v80, rebuild required for effect.
- `test/callgraph.test.js` (+8, v80): `cls.x` attribute assignment records
  origins; `self.handler = mod.fn` attributes to the module function;
  `self.orig = Class.method` attributes to the class method; call results
  don't attribute; nested attribute chains don't attribute; JS
  `this.handler` parity; a builtin-named attribute (`self.get = mod.fn`)
  attributes by reference instead of counting external; end-to-end through
  `buildIndex` with a real `import pkg.mod as mod` binding.

## [0.405.0] - 2026-12-05

### Added

- **Call-graph recall: module-alias receivers narrow to the imported
  module's own definitions (parser v79)**: after
  `from skillspector.nodes.analyzers import static_patterns_memory_poisoning
  as mp_module`, `mp_module.analyze(...)` had no usable evidence —
  `candidatesByHint` only narrowed *class* receivers via
  `classPaths.get(receiver)`, so a module alias was left in the pool of all
  16 same-named `analyze` definitions and counted ambiguous. Now, when the
  receiver is not a repository class name and its import binding resolves
  to exactly one repository file, candidates narrow to that file's
  **module-level** definitions with the called name. Conservative guards:
  a repository class with the receiver's name anywhere keeps the original
  class path (no cross-file guessing when the class is declared elsewhere),
  multi-source bindings and files without a module-level match keep the
  original ambiguity. Quantified (diag:calls, v78 → v79;
  calls/unresolved/ambiguous/external): AITester
  30,268/428/3,854/58,189 → **30,611**/428/**3,511**/58,189 and
  skillspector 4,954/137/470/8,265 → **5,195**/137/**229**/8,265 — **+584
  true edges, −584 ambiguous, zero unresolved/external change**; normalized
  per-edge A/B diff: AITester +343/−0, skillspector +241/−0. Sampled new
  edges are genuine module-alias calls (`pricing.load_price_table`,
  `gen.load_price_table`, `sa.main`, `behavioral_ast.node`,
  `mp_module.analyze`, `_agent_cli.is_available`, …). Index fields
  unchanged; parser v79, rebuild required for effect.
- `test/callgraph.test.js` (+4, v79): named and dotted module-alias receivers
  narrow to the bound file; a target file with only a same-named method
  keeps ambiguity; a class-named receiver keeps its class-method attribution
  instead of being rewritten by the module branch; no import evidence keeps
  ambiguity.

## [0.404.0] - 2026-12-04

### Added

- **Call-graph recall: bare calls through pure reference bindings attribute to
  the referenced callee (parser v78)**: `orig_init = LLMAnalyzerBase.__init__`
  followed by `orig_init(...)`, or `strip = static_runner._strip_markdown_structure`
  followed by `strip(...)`, calls the referenced function/method itself — yet
  the call site was only matched by its variable name, so it stayed unresolved
  (or, worse, was claimed by an unrelated same-named function, or counted as a
  Python builtin because the *variable* was named `strip`). `receiverOrigins`
  now records an optional `ref` flag when every binding of the name is a pure
  reference — no call parentheses, no `new`, not a `self.`/`this.` root. Bare
  calls then resolve against the reference target instead of the variable name:
  ① a repository class root (`Class.method`) limits candidates to that method
  **in the class's declaring files**; ② a module root with a unique import
  binding (`mod.fn`) limits to module-level definitions in the bound file;
  ③ a bare identifier (`cb = handler`) uses same-file definitions first, then
  import bindings by original export name — a bare name that is only a
  parameter/local has no visible same-named definition and stays unresolved
  rather than guessing across files. Call results (`x = Class.method()`) carry
  no flag: `x(...)` invokes the *return value*, which is different semantics.
  Multi-branch bindings require **every** producer to resolve and the union of
  targets to be the only pool (two different targets ⇒ ambiguous), so a partial
  evidence chain never produces an edge. Quantified (diag:calls, v77 → v78;
  calls/unresolved/ambiguous/external): AITester
  30,243/453/3,854/58,189 → **30,268**/**428**/3,854/58,189 and
  skillspector 4,929/142/483/8,272 → **4,954**/**137**/**470**/**8,265** —
  net **+50 true edges, −30 unresolved, −13 ambiguous**; normalized per-edge
  A/B diff: AITester +26/−1, skillspector +25/−0. The single dropped edge was a
  same-name coincidence (`real = cbd._h2_structure_drift` in
  `test_bilingual_skeleton_es.py` previously pointed at an unrelated `real`
  function in another test file); every sampled new edge is a genuine
  `alias = target` reference (doctor probe matrix, first-valid-model-name,
  `_h2_structure_drift`, `LLMAnalyzerBase.__init__`/`parse_response`/
  `build_prompt`, `node`, `strip`, …). Index change: optional
  `files[].receiverOrigins[].ref` (schema v10 unchanged); parser v78, rebuild
  required for effect.
- `test/callgraph.test.js` (+6, v78): `ref` flag only for pure references
  (call results, literals and `self.` roots excluded); class-method reference
  attribution replacing a same-named free function; module-function and bare
  identifier reference attribution; call-result bindings staying on the
  original (name-based) path; multi-branch producers with different targets
  yielding ambiguity instead of an edge; invisible cross-file same-name
  identifiers not guessed.

## [0.403.0] - 2026-12-04

### Fixed

- **Call-graph recall: multi-line parenthesized Python from-imports lost their
  whole imported-name list (parser v77)**: `from x import (\n  A,\n  B,\n)`
  — an extremely common real-world style — produced `imported: []`, so the
  dependency edge carried no symbols, no import binding was established, and
  every bare call to the imported names (`fail`, `ok`, `skip`, …) fell to
  multi-candidate ambiguity. Fix in `src/deps.js`: `joinParenImportNames`
  splices lines up to the closing paren and strips the parentheses (handling
  single-line `from x import (a)` and in-paren trailing comments; the loop
  then skips the consumed continuation lines). Fix in
  `src/import-provenance.js`: bare Python specifiers are now checked against
  repository module chains (every dotted suffix of each .py path, with
  `__init__.py` mapping to its directory) — an exact full-chain match (the
  sys.path idiom: `from emse_dsl_diag3 import x` with
  `experiments/emse_dsl_diag3.py` in the repo) is no longer mis-classified
  external, while a mere last-segment coincidence (`langgraph.graph` vs the
  repo's `graph.py`) does not count — **this latent mis-externalization was
  exposed by the name-capture fix and would have dropped true edges**.
  Also `src/callgraph.js`: `str.format` enters `PYTHON_BUILTIN_METHODS`
  (string-template constants' `TEMPLATE.format(...)` was counted as a recall
  gap). Quantified (diag:calls, v76 → v77): AITester
  29,554/493/4,458/58,234 → **30,243**/453/**3,854**/58,189 (+689 true
  edges, −604 ambiguous, −40 unresolved) and skillspector
  4,845/145/567/8,269 → 4,929/142/483/8,272 (+84 edges, −84 ambiguous);
  verified by normalized per-target A/B edge diff: **zero call edges lost** on
  both corpora, new edges are exactly the import-target families
  (e2e_probe `fail`×204/`ok`×70, workflow `_should_debug`×49, analyzer
  `node`×83 …). Attribution/import-extraction change; index fields
  unchanged, rebuild required for effect.

### Added

- `test/deps.test.js` (+1): the multi-line paren from-import (names,
  aliases, single-line paren form, in-paren trailing comment, no
  re-registration of consumed lines). `test/callgraph.test.js` (+4, v77):
  end-to-end binding-driven attribution through a multi-line import, the
  sys.path module-chain guard (repo resolution, not external), the
  non-matching external package staying external (`langgraph.graph` vs
  `graph.py`), and `str.format` on a template constant counting external.

## [0.402.0] - 2026-12-04

### Fixed

- **Call-graph accuracy: cross-file re-export provenance and DOM-global
  receivers (parser v76)**: two precision gaps surfaced by the v74/v75
  diagnostics on this repository. (1) `import { act } from './dom-harness.mjs'`
  left 61 `act(...)` sites unresolved even though the defining file binds
  `act = React.act` — a member of the external React module; dually,
  `import { React } from './dom-harness.mjs'` (which re-exports the real
  npm `react`) let `React.createElement(...)` build **false edges** to the
  stub React's `createElement` (2 sites: `test/client-faults.test.js:35`,
  `test/client-fault-paths.test.js:136`). The origin-based external proof
  only looked at the calling file's own bindings. Fix in `src/callgraph.js`:
  `externalByCrossFileBinding` — when a bare callee or receiver chain root
  resolves through a **unique import binding** to a repository file, the
  defining file's module-level origin (`act = React.act` → external via its
  npm-declared `boundModules`) and its own external bindings (the re-exported
  `React`) now prove the call external; multi-source or non-unique bindings
  keep the candidate-enumeration semantics, and genuine repo re-exports
  (`import { render } from './impl.js'`) still build true edges. (2)
  `document.createElement('div')` built false edges to the same stub
  `createElement` (`test/lib/dom-harness.mjs:112`,
  `test/client-fault-paths.test.js:132`): receivers/chain roots named
  `document`/`window`/`globalThis` (and siblings) with no type evidence now
  resolve DOM document/element methods (`DOM_METHODS`, ~30 names) as
  external — behind the same evidence gates as the built-in instance
  shortcut, so a repository class named `document` still wins. Quantified
  (diag:calls, v75 → v76): self-repo unresolved 545 → **484** (61 `act`
  sites externalized) and **4 false edges removed in total** (2
  React.createElement + 2 document.createElement); AITester
  (29,554/493/4,458/58,234) and skillspector (4,845/145/567/8,269)
  completely unchanged — verified by normalized per-target A/B edge diff
  with no new edges beyond the new code's own self-calls. Attribution-only
  change; index fields unchanged, rebuild required for effect.

### Added

- `test/callgraph.test.js` (4 tests, v76): cross-file external member via
  bare call (and the undeclared-package non-overreach), cross-file external
  module object not claiming same-name repo candidates (and its undeclared
  fallback), genuine repo re-export still building true edges, and the DOM
  table with the repository-class evidence gate.

## [0.401.0] - 2026-12-04

### Fixed

- **Call-graph recall: the 20,000-edge global cap silently dropped a third of
  the largest corpus's true edges and under-counted its diagnostics; raised to
  50,000 with a counting-mode dropped-edge disclosure (parser v75)**: measuring
  AITester with an unlimited budget showed **29,554 attributed call edges** —
  the released 20,000 cap quietly discarded 9,554 true edges (32%), and because
  the cap's early break aborted the whole adjudication loop, the tail's
  unresolved/ambiguous/external sites were never counted either (the reported
  388/3,595/48,378 were partial). Fix in `src/callgraph.js`:
  `MAX_CALL_EDGES_TOTAL` 20,000 → 50,000 (covers all three corpora with ~70%
  headroom; adjudication cost is bounded by total call sites, which the
  per-file cap already bounds), and the loop now runs in counting mode past
  the cap: it keeps adjudicating every remaining site and records
  `edgesDropped` (call-resolved sites beyond the budget) instead of breaking,
  so truncated corpora still report complete ambiguous/unresolved/external
  counts. `buildCallEdges` accepts an optional 6th `{ maxEdges }` injection
  (tests/diagnostics); `src/indexer.js` surfaces the additive optional
  `stats.callsEdgesDropped`, `src/tool-status.js` exposes it in the structured
  `callGraph` output, and both renderers disclose it — the CLI
  `(N more edge(s) beyond the global cap)` and the panel locale string
  （全库上限外另弃 N 条边）— alongside the existing boolean
  `callsTruncated`. Quantified: AITester now reports complete, stable numbers
  (29,554 calls / 493 unresolved / 4,458 ambiguous / 58,234 external, was a
  truncated 20,000/388/3,595/48,378) and keeps all 9,554 previously dropped
  true edges; skillspector (4,845) and self-repo (7,645) are under the cap and
  unchanged apart from new tests' own sites. Per-file cap disclosure (v73)
  is untouched.

### Added

- `test/callgraph-boundaries.test.js` (+1 test, updated 1): the global cap
  now asserts retained-edge count **and** `edgesDropped` (500 past the cap),
  and a small injected `{ maxEdges: 2 }` case proves ambiguous/unresolved
  sites are still adjudicated after the budget is spent. `test/status.test.js`
  gains a `callsEdgesDropped` fixture asserting both the structured field and
  the CLI rendering; the missing-index shape gains `edgesDropped: 0`.

## [0.400.0] - 2026-12-04

### Fixed

- **Call-graph accuracy: external proof for JS/TS module objects (default
  imports, `require` defaults, npm-declared specifiers) and destructuring
  bindings; the v71 builtin shortcut now requires repo-rooted origin
  evidence (parser v74)**: continuing the v73 diagnostics, the self-repo
  call graph still showed 910 unresolved dominated by `client.js`: 273 `h`
  (`const h = React.createElement` module-level aliases), 84 React hooks
  destructured from the external `React` module (`useState`/`useMemo`/
  `useEffect`/`useRef`), plus `JSDOM`/`act`/`fileURLToPath`. Four
  independent gaps kept these from proving external: (1) object
  destructuring (`const { useState } = React`) never recorded origin
  bindings; (2) `producerOf` returned `''` for member references and bare
  identifiers without call parentheses (`const h = React.createElement`
  never produced an origin); (3) JS default-import and
  `const NAME = require('mod')` local names were not module-object
  bindings in `boundModules`; (4) `externalImportSpecifier` categorically
  refused non-`node:` JS specifiers, so a package.json-declared `react`
  could not be proven external even with everything else in place. The
  same gaps produced symmetric false edges: `path.resolve(...)` in
  `scripts/verify-*.mjs` built edges to the same-file `resolve()` helper
  (3 in verify-arch, ambiguous in verify-wiki/verify-host-tokens/
  corpus-fixture), `assert.fail(...)` in two test files built edges to
  `scripts/verify-branches.mjs:fail`, and local `.set()`/`.add()`/`.push()`
  on Maps/Sets/Arrays resolved to module-local same-name helpers; on
  AITester v73's cap raise exposed 72 `m.group(1)` false edges to a repo
  function `group`, 46 `.count()` and 2 `str.find(` likewise. Fix in
  `src/callgraph.js`: `parseBindings` records per-local-name origins for
  object destructuring, `producerOf` accepts dotted-member references and
  bare identifiers as producers, `producerProof` counts an externally
  bound module-object root as external proof, `bareCallOriginIsExternal`
  adjudicates bare calls via their origin (`h(...)` when `h`'s chain root
  is an external module binding), `receiversFromSites`/`extractCalls`
  extend origin collection to bare callee names, and the untyped-receiver
  builtin shortcut is gated by the new transitive `originPotentiallyRepo`
  (only repo-symbol/class roots — including backtracking through the
  file's origin table, mirroring `transitiveRootExternal` — block the
  shortcut; a bare `for doc in docs` loop-variable origin does not, which
  is what first flipping these bindings regressed AITester by +617
  ambiguous when the gate was mere origin existence). `src/deps.js`
  `jsRequireRecords` records `const NAME = require('mod')` default
  bindings (position-verified so same-line argument requires don't
  alias); `src/import-provenance.js` accepts package.json-declared JS
  specifiers and enters default-import/require-default local names into
  `boundModules`; `src/stack.js` collects `stack.externalNpmSpecifiers`
  (version specs only, `workspace:`/`file:`/`link:` excluded);
  `src/indexer.js` passes them to `buildCallEdges` (5th parameter).
  Quantified by `npm run diagnose:calls` on the three corpora
  (unresolved / ambiguous / external):

  | corpus | v73 | v74 |
  |---|---|---|
  | AITester | 393 / 3,837 / 47,878 | 388 / **3,595** / 48,378 |
  | skillspector | 169 / 567 / 8,245 | **145** / 567 / 8,269 |
  | self-repo | 910 / 1,192 / 23,043 | **544** / **1,162** / 23,485 |

  Verified by per-site A/B verdict diff (aggregated by target symbol,
  line numbers normalized): AITester removes **120 false edges** (72
  Match.group + 46 str/list.count + 2 str.find) and, because those early
  false edges no longer consume the 20,000-edge global cap, recovers
  **132 true edges** (`Synth` fixture methods in
  `tests/test_invocation_caliber_cg.py`, previously cut by the cap);
  skillspector unchanged apart from the unresolved improvement; self-repo
  removes **14 false edges** (3 `path.resolve`→same-file `resolve`,
  2 `assert.fail`→verify-branches:fail, 7 module-local `.set()`,
  1 `.push()`, 1 `React.createElement`) with call edges 7,630 → 7,624.
  Known residual debt (1 new false edge, documented): the conservative
  gate means `const { symbols } = cppScanTypeDeclarations(lines)` +
  `symbols.push(...)` in `src/symbols.js` keeps the builtin shortcut off
  (the repo function's return value may be a repo object) and the
  same-file unique candidate then builds one edge to the module-local
  `push` arrow; return-type inference (future parser version) resolves
  it. Index fields: additive optional `stack.externalNpmSpecifiers`
  (readers treat absence as "no declared packages", reverting to the
  `node:`-only gate) and a wider `files[].receiverOrigins` collection
  (same field, JS/TS object destructuring now recorded); rebuild the
  index for the new attributions.

### Added

- `test/callgraph.test.js` (5 tests, v74): object-destructuring and
  pure-reference origin extraction, React default-import bare calls
  proven external via declared npm specifiers (and the undeclared
  non-overreach), loop-variable origins not blocking the builtin
  shortcut, repo-function destructuring locals staying conservative, and
  `producerIsExternal` module-binding semantics. `test/deps.test.js`
  gains the LHS `require` default-binding test and `test/stack.test.js`
  the `externalNpmSpecifiers` fixture (workspace/file/link excluded).

## [0.399.0] - 2026-12-04

### Fixed

- **Call-graph coverage: the per-file 500 call-site cap silently truncated the
  largest files' call graphs; raised to 4,000 with honest disclosure
  (parser v73)**: found while diagnosing why `useState`-style hook calls in
  `client.js` never appeared anywhere — `client.js` reaches the per-file cap
  at line 2,009 of 5,425, so two thirds of the file's calls were dropped
  without a trace. The problem is systemic: 13 of this repository's 229 files
  hit the cap (including `src/symbols.js`, `src/indexer.js`, `src/deps.js` —
  the plugin's own core), 16 of AITester's 1,000 files (the big experiment
  scripts) and 2 of skillspector's 181. Fix in `src/callgraph.js`:
  `MAX_CALL_SITES_PER_FILE` 500 → 4,000 (no corpus file comes close: the
  largest single file needs far fewer), `extractCalls` returns
  `callSitesTruncated` when the cap is reached, the indexer records the
  additive `files[].callSitesTruncated` and rolls it into
  `stats.callSitesTruncatedFiles`, and `repowiki-status` plus the Repo Wiki
  overview stat disclose it (`Call graph: … (N file(s) call-site capped)`)
  separately from the global edge budget. Quantified on the three corpora:
  visible call sites 24,843 → 32,775 (self, +7,932), 88,666 → 92,739
  (AITester) and 13,412 → 13,826 (skillspector); attributed call edges
  self-repo 5,879 → **7,626 (+1,747, zero edges lost — verified by an
  A/B edge diff aggregated per target)** and skillspector 4,594 → 4,845
  (+251); AITester keeps its 20,000-edge global cap. The newly reported
  unresolved/ambiguous increases are previously invisible sites now honestly
  disclosed (self-repo unresolved 238 → 910, dominated by client.js: 273 `h`
  — `const h = React.createElement` module-level external aliases, 84 React
  hooks destructured from the external `React` module, plus the documented
  `act` re-export debt). Those two external-binding gaps are the quantified
  next diagnostics targets.

### Added

- `test/callsites-cap.test.js` (5 tests): the 4,000 constant, truncation flag
  on overflow with bounded excess, absence of the flag below the cap,
  `receiverOrigins` co-existence, and the Python path. `test/status.test.js`
  gains an inline-index test asserting the `Call graph:` line renders the
  per-file cap count.

## [0.398.0] - 2026-12-04

### Fixed

- **Call-graph accuracy: method calls on anonymous literal receivers no longer
  build false edges (parser v72)**: `npm run diagnose:calls` on this repository
  showed `repeat` as the largest unresolved name (50 sites) — every one was
  `'a'.repeat(40)`-style string-literal calls, and the same shape hides
  false edges elsewhere. The masking pipeline blanks string/number/regex
  literals including their quotes, so `'x'.split(...)`, `"".padStart(...)`,
  `` `${x}`.trim() ``, `/re/.test(s)` and `40..toFixed(2)` all collapse into
  bare call sites indistinguishable from real bare calls: a same-named
  repository function claims them (single candidate → false edge) or they
  report as fake recall gaps. Fix in `src/callgraph.js`:
  `isAnonymousReceiver` detects on the masked line that the dot before the
  callee is preceded by a non-identifier, non-`)`/`]`/`}`/`?` character
  (consecutive-dot count separates `40..x` from the spread `...f(`), and
  `matchSitesForLine` records the additive optional `receiverAnonymous` on
  the site; `resolveCallSite` adjudicates before candidate enumeration —
  language built-in instance table or the shared prototype-method table hit
  counts as external, everything else as unresolved, never a repository
  edge. `)`/`]`/`}` (function-result/bracket receivers) and `?` (optional
  chaining `x?.y.run()`) are deliberately excluded: those receivers can name
  repository objects and keep the established bare-candidate semantics
  (known debt, documented as needing data-flow analysis). Quantified on the
  three corpora: this repository unresolved 288 → 238 (`repeat` −50) with
  ambiguous unchanged and no edges lost; AITester loses **one false edge** —
  `"{} 模型 × …".format(...)` in `scripts/run_all_tests.py` was attributed to
  the repository's own `utils/logging_utils.format` — and one previously
  cap-dropped real edge is disclosed as the 20,000-call edge cap moves;
  skillspector is field-for-field unchanged. The remaining largest
  self-index unresolved block is `act` (61 sites, all
  `import { act } from './lib/dom-harness.mjs'` where the harness does
  `const act = React.act`): that needs a cross-file external-alias proof
  (module-level binding of an imported member re-exported to other files);
  measured at 0 sites in AITester and skillspector, so it stays a documented
  debt rather than a schema-level mechanism.

### Added

- `test/callgraph-anonymous-receiver.test.js` (9 tests): literal builtin
  methods external (JS + Python instance tables and the shared
  prototype-method fallback for RegExp `test`/`exec`), out-of-table names
  never claimed by same-named repository functions, optional chains /
  function results / spread calls / identifier receivers keep the original
  verdict, real-source extraction marking, non-table languages, and
  old-index compatibility (sites without the new field behave as before).

## [0.397.0] - 2026-12-04

### Fixed

- **Call-graph accuracy: untyped-receiver Python built-in instance methods now
  count as external (parser v71)**: fourth round of the diagnostics-driven fix
  chain, symmetric with the JS mechanism shipped in v70. `npm run diagnose:calls`
  on AITester showed `get` alone accounting for 4,627 of 6,593 ambiguous sites
  (`row.get(…)`, `state.get(…)`, `record.get(…)` are dict access on locals with
  no type evidence), and because the repository defines several `get` methods
  every such site was either a false edge (single candidate) or inflated
  ambiguity (several candidates). Fix in `src/callgraph.js`: a curated
  `PY_BUILTIN_INSTANCE_METHODS` table (dict/list/set/str/bytes/datetime/
  re.Match/re.Pattern/pathlib/hashlib members) joins the JS table behind
  `BUILTIN_INSTANCE_TABLES`, and `isUntypedReceiverBuiltinCall` now selects the
  table by language and demands that all evidence axes be empty — no import
  binding, no assignment origin, no local class, no type annotation that points
  at a repository class, and no implicit-instance receiver. `this`/`self`/`cls`/
  `super` never take the shortcut, which also closes a v70 regression found by a
  minimal repro this round: `this.push()` inside a JS class defining its own
  `push` had been classified external because the self-reference was not
  excluded; it keeps its owner/inheritance-chain attribution again. The
  `receiverType` axis is new for JS/TS too and proved subtler than expected:
  the first attempt honored every annotation, which let `seen = new Map()`
  receivers (inferred type `Map`, not a repository class) escape the shortcut
  and built 26 false edges to this repository's own module-local `set` helpers;
  annotations now count as evidence only when they name a repository class.
  Quantified on the three corpora: AITester ambiguous 6,593 →
  **3,097 (−53%)** with `get` 4,627 → 1,231 (the remainder carries real type
  evidence and stays ambiguous by design); skillspector keeps all real edges, loses
  **7 false edges** — each verified in source as a pathlib `Path.resolve()`
  call (`args.input_dir.resolve()`, `yara_rules_dir.resolve()`,
  `tmp_path.resolve()`, …) previously mis-attributed to the repository's own
  `input_handler.resolve` method — and unresolved 182 → 167; the self-index
  changes only by four new edges from the added tests and helper (ambiguous
  and unresolved byte-identical to baseline). Two AITester sites newly appear
  in the unresolved list because the 20,000-call cap moved as ambiguity moved
  to external — they were silently dropped before, their verdict is unchanged.- Benchmark decoy correction: `bench.mjs`'s receiver-provenance and
  closure-capture segments used built-in method names (`findall`, `group`) as
  the mis-attribution decoy; v71's shortcut now correctly intercepts those, so
  the decoys moved to non-builtin names (`parse_pattern`) so the segments keep
  proving the origin-evidence path.

### Added

- `test/callgraph-builtin-method-py.test.js` (10 tests): single-candidate false
  edge elimination, multi-candidate ambiguity absorption, `self`/`cls` local
  attribution preserved, assignment-origin / type-annotation / local-class
  evidence keeps real edges, table coverage across the container, string,
  datetime, regex, pathlib and hashlib families, custom same-name methods keep
  the original verdict, and non-Python languages are unaffected. The JS suite
  gains four tests: the `this`/`super` v70 regression guard, type-annotation
  evidence (repository class vs builtin type), and unchanged behavior for
  annotated receivers.

## [0.396.0] - 2026-12-04

### Fixed

- **Call-graph accuracy: untyped-receiver JS built-in instance method calls now
  count as external (parser v70)**: third round of the diagnostics-driven fix
  chain. `npm run diagnose:calls` first gained optional ambiguous-site
  collection (`buildCallEdges` takes an `ambiguousDiagnostics` sink; the script
  aggregates by name / receiver / file and guards `stats.callsAmbiguous`
  drift), and the picture was unambiguous: of 524 ambiguous sites in this
  repository, 486 were `.push()` and 37 `.add()` on local `const x = []`
  variables. Such receivers carry no type evidence (literal-array assignments
  build no `receiverOrigin`), so when the repository also defines a `push`
  method (queue classes, stacks) the call site was attributed to it — a
  **false edge when the pool has one candidate**, genuine ambiguity when it has
  several. Fix in `src/callgraph.js`: a conservative `JS_BUILTIN_INSTANCE_METHODS`
  table (Array/Map/Set/String/Object/Promise members that are almost always
  built in) plus `isUntypedReceiverBuiltinCall`, which requires the JS language
  family, a table member, and **zero type evidence** for the receiver (no
  import binding, no `receiverOrigin`, no class path under that name). The new
  check is merged with the existing out-of-index producer-origin evidence into
  `externalByReceiverEvidence`, adjudicated before candidate enumeration, which
  also trims `resolveCallSite` complexity 15 → 14 and holds the architecture
  baseline. Quantified two ways: diagnostics on this repository
  ambiguous 524 → **31 (−94%)**, calls 1546 → 1449; self-corpus index A/B
  calls 6079 → 5839 (**−240 false edges**), ambiguous 1658 → 942,
  external 16633 → 17595, unresolved 294 → 288, with symbols and edges
  otherwise byte-identical. AITester (mostly Python, so the JS mechanism is
  not reached) and skillspector (receivers all have type evidence) show **zero
  field-level diff** in the deep-diff A/B — confirmed no regression.
- Test expectations corrected twice by the existing machinery: Python `push`
  was already external via the language-agnostic `EXTERNAL_METHODS` table, and
  a receiver that happens to be a local class name keeps its original verdict.

### Added

- `test/callgraph-builtin-method.test.js` (7 tests): single-candidate false
  edge elimination, multi-candidate ambiguity absorption, assignment-origin
  evidence still builds the real edge, local-class-name receiver keeps the
  existing verdict, built-in table membership, non-JS languages are not
  affected, and a custom same-name method stays ambiguous.

### Changed

- `npm run diagnose:calls` now optionally collects ambiguous call sites
  (by name, receiver, and file) with a drift guard, completing the
  unresolved + ambiguous diagnostics pair.

## [0.395.0] - 2026-12-04

### Changed

- **Call-graph accuracy: `import a.b.c as alias` module aliases now resolve
  constructor calls (parser v69)**: continuing the diagnostics-driven method
  from R40. Running `diagnose:calls` on all corpora first separated
  signal from noise: AITester's top unresolved names (`_suite_has_effective_pass`
  etc.) turned out to be the target repository's own broken imports (no `def`
  anywhere — the extractor correctly reports them), and module-level variable
  aliases require value-flow analysis, correctly left unresolved. The real gap
  surfaced through a minimal two-file repro plus a temporary instrument around
  `resolveCallSite`: `import pkg.mod as pm` edges carry no `symbols`, so
  `collectEdgeSymbols` never built a binding for `pm`, leaving `pm.Foo()`
  without the `receiverScope` that the `from pkg import mod as alias` path
  already had. Fix in `src/callgraph.js`: `collectModuleAliasBindings` builds
  local bindings for dotted-import aliases (symbols empty and `alias.from`
  contains `.` to distinguish named-symbol aliases), so `alias.Foo()` narrows
  constructor attribution to the uniquely bound file — symmetric with the
  existing from-import mechanism. The instrument also corrected an initial
  misdiagnosis (the from-import form was fine; the dotted form was not).
  New test file (6 tests): binding construction, constructor narrowing across
  duplicate class candidates, from-import regression guard, end-to-end edge
  creation, honest ambiguity for method calls on module objects (`ambiguous`
  rather than guessing), and no binding for alias-less dotted imports.
  Measured impact: AITester unresolved 387 → 377 (−10); skillspector and the
  self-repo are field-for-field unchanged. Complexity kept under the arch
  baseline (helper extraction, 16 → ≤15) and one new duplicate block from the
  test helper avoided (inline directory setup + import-order shuffle);
  `docs/compatibility.md` version chain updated for v69. All nine gates green.

## [0.394.0] - 2026-12-04

### Changed

- **Call-graph accuracy: regex literals no longer produce phantom call
  sites (parser v68)**: surfaced by `npm run diagnose:calls` on this
  repository itself — the top unresolved name was `b(20)` with no real
  `b()` code anywhere. Root cause: `maskSources` masked comments and
  strings but not regex literals, so `/\b(?:enum)\b/.test(...)` had its
  `b(` matched as a call site. Fix in `src/callgraph.js`:
  `isRegexLiteralStart` treats a `/` as a regex opening when the
  previous significant character sits at an expression start (line
  start, `=([{,;!&|?<>+\-*%^~:`, or a trailing `return`); division
  never qualifies because both operands are identifiers/literals/`)`/`]`.
  `maskRegexChar` consumes to the matching `/` with character-class
  and `\/` escape handling, and `regexClass` state rides on `MaskState`.
  Only javascript/typescript/jsx/tsx/mjs/cjs activate the detection;
  other languages keep `/` as pure division. Complexity kept under the
  arch-baseline threshold by extracting `tripleQuoteStart` and switching
  the quote/line-terminating mode dispatch to two small `Set`s
  (maskCodeChar and maskSources both 16 → ≤15).
  Measured impact: `diagnose:calls -- src` unresolved 85 → 49 (−42%),
  calls 1556 → 1542. A/B: AITester unchanged field-for-field;
  skillspector improves attribution in the one file containing regex
  literals (phantom `isLikelyUrl` site replaced by the real `.test()`,
  symbols/edges/totals unchanged, `callsExternal` +2).
  New test file (9 tests): phantom `\b(?:` removal, class/escape/flag
  handling, division safety, `return`/ternary/object-value regex
  positions, real `.test` calls preserved, non-JS division untouched,
  regex text inside strings still covered by quote masking.
  Also rolls `docs/benchmarks.md` forward with a v0.393.0 measurement
  under the current bench output format (1000 files 64/22 ms cold/warm
  85 MiB; 5000 files 238/104 ms 170 MiB; ~21× headroom under the 5 s
  target). All nine gates green; `npm audit` stays at 0 vulnerabilities.

## [0.393.0] - 2026-12-04

### Changed

- **Symbol extraction: JS/TS class expressions and Java/C# single-line
  class/interface members (parser v67)**: two long-standing extraction
  gaps surfaced by probe, now closed with two focused edits in
  `src/symbols.js` plus 15 tests.
  `pushJsClassDecl` learns class expressions: `const A = class {…}`,
  `const B = class Inner {…}`, `const C = class extends Base {…}` —
  named expression classes take the name after `class`, anonymous ones
  take the binding name (matching `Function.prototype.name` semantics),
  and `classify(`/`classical(` style false positives are blocked because
  `class` must be followed by `{`, a name, or `extends`. Method
  extraction reuses the existing multi-line and opener scanners.
  New `pushJvmLikeOpenerMethods` (shared by Java and C#) registers
  members after the opening `{` on a single-line class or interface —
  `class D { void run() { … } }`, `interface Opts { void run(); }` —
  mirroring the JS single-line class scanner: a method whose body
  closes on the opener line is registered with its body-tail `endLine`
  (clamped to the type body), signature sequences split on `;`, and
  cross-line method bodies stay with the existing per-line loop.
  Both fixes also remove false module-level call sites (registered
  method heads are definition lines), the same motivation as the v64–v66
  single-line/signature fixes.
  Verified by A/B on three corpora: AITester and skillspector indexes
  are field-for-field unchanged (neither contains the new shapes); the
  self-repo diff is entirely the new code being indexed. Also fixed an
  accidental 18-line helper duplication introduced in the R37
  hybrid-search-edges3 test (rebuilt the self index first, which is
  required after any parser bump — a stale v66 index had shifted symbol
  lines and produced phantom complexity regressions: 0→6 high, max
  14→26; after rebuild the architecture facts returned to 0 high / max
  14 / 17 duplicate blocks / score 65, matching the baseline).
  `docs/compatibility.md` version chain and the JS/Java/C# symbol rows
  updated for v67. All nine gates green.

## [0.392.0] - 2026-12-04

### Changed

- **Coverage-ledger freeze plus host-compatibility check (docs-only)**:
  `docs/coverage-ceiling.md` gains the third first-hand case study:
  `stack.js` at 91.49 as a V8 branch-counting artefact (nine guard tests
  added in R37 left the module figure unchanged while reported
  uncovered ranges grew 56 → 83). The measurement section expands from
  two known traps to three — guard-style ternaries never enter the
  branch denominator, so such figures do not move regardless of test
  effort, and the tests' value is behavior locking, not percentages.
  The executive summary and module table roll forward to v0.391.0
  figures (branches 92.28, lines 99.43, functions 97.94).
  Also re-ran `npm run verify:host` per the README upgrade-regression
  checklist: every theme token referenced by `client.js` still exists in
  the current host app's bundled CSS with dark-mode redefinitions, so
  the host-drift self-check mechanism (v0.22.0) remains effective.
  All nine gates green; no parser, schema, or product-code change.

## [0.391.0] - 2026-12-04

### Changed

- **Branch-coverage batch nine: ecosystem-parser guards plus a V8
  counting-quirk finding (test-only)**: two new test files (10 tests, no
  product-code changes).
  `test/stack-edges.test.js` (9) covers the stack ecosystem parsers'
  guard semantics: `*.podspec.json` in four shapes (valid spec, broken
  JSON, array, null — previously entirely untested since existing tests
  only exercised the Ruby-syntax `.podspec`), the collect closure's four
  guards (duplicate dependencies, non-string constraint omits version,
  non-object dependencies yield nothing, subspecs still gathered),
  Ruby podspecs without name/version, `composer.json` where broken JSON
  and null return without counting while an empty array counts 0, a
  non-string composer name/version, an opam file without name/version
  (project name falls back to the file name), a `project.godot` without
  `config/features`, and unmapped mix/pub dependencies counting only
  toward dependency totals.
  `test/hybrid-search-edges3.test.js` (1) covers the positive-integer
  `offset` cross-page slice (total invariant under offset, truncation
  per `total > offset + limit`).
  New measurement finding: after adding the nine stack guard tests the
  reported uncovered ranges *grew* (56 → 83) while the module branch
  figure stayed 91.47–91.49 — these guard ternaries simply do not enter
  the V8 branch denominator, reinforcing the ledger conclusion that
  `stack.js` at 91.49 is a counting-method artefact (real behavior
  coverage is far higher). Whole-suite branches 92.11 → 92.28 with all
  nine gates green; no parser or schema change.

## [0.390.0] - 2026-12-04

### Changed

- **Real-corpus A/B zero-regression verification plus ledger rollover
  (docs-only)**: the four coverage batches v0.385.0 → v0.389.0 (R32–R35,
  +103 tests across 13 modules) were pure test-only changes with no
  parser bump; their behavioral safety is now proven with a real-corpus
  A/B run. Both checkouts were built via `git worktree` (baseline tag
  v0.385.0 vs HEAD) and indexed two third-party repositories through the
  same fake-fs-driven `buildIndex` harness. AITester (1000 files /
  21741 symbols / 4284 edges / 20000 calls) and skillspector (181 files
  / 3407 symbols / 639 edges / 4601 calls) both produced
  **field-for-field identical** indexes after normalizing
  `generatedAt` / `durationMs` — no regression from the coverage work.
  `docs/coverage-ceiling.md` gains a "regression protection" section
  recording the method, this round's numbers, and the convention to
  re-run the ~30-second A/B before every pure-test release; its module
  table rolls forward to v0.389.0 figures (transfer 97.52, references
  95.03, call-insights 86.82 with its C class exhausted). Compatibility
  check confirms INDEX_SCHEMA_VERSION 10 / parser v66 still match
  `docs/compatibility.md`. All nine gates green; no parser, schema, or
  product-code change.

## [0.389.0] - 2026-12-04

### Changed

- **Branch-coverage batch eight: transfer fake-fs sweep (test-only)**:
  one new test file (13 tests, no product-code changes).
  `test/transfer-edges.test.js` lifts `transfer.js` branches
  91.51 → 97.52 (100% lines).
  `copyTree`: the 24-level depth cap failing the oversized directory,
  mid-iteration cancellation (the second signal path beyond the
  pre-cancelled case), and the 20-item failure-detail cap (21 bad files
  report 20 details and 21 skipped).
  `readSnapshotManifest`: `stat` throwing falls back to a direct read,
  corrupt JSON text vs non-missing read errors reported separately
  (EACCES still reports `exists: true`), and `maxBytes` accepting only
  positive integers with the exact-equal boundary still allowed.
  `writeSnapshotManifest`: the `partial` flag round-trips into the file.
  `verifySnapshot`: non-integer limits fall back to the default, messages
  matching `/not found/i` count as missing while other read errors count
  as unreadable, the cap marks `capped`, and entries with absolute
  paths / `..` traversal / duplicate paths / non-string fields count as
  invalid. `dirHasContent`: resolve / stat / listDir failures all yield
  false.
  Expectation corrections found by probe: backslash normalization
  produces a legal path (not a duplicate), and the exact-equal manifest
  size is still allowed (only strictly larger is rejected).
  Whole-suite branches 92.11 → 92.19 with all nine gates green; no
  parser or schema change.

## [0.388.0] - 2026-12-04

### Changed

- **Branch-coverage batch seven: C-class items from the unreachability
  ledger (test-only)**: three new test files (21 tests, no product-code
  changes).
  `test/call-insights-edges2.test.js` (4) lifts `call-insights.js`
  branches 85.83 → 86.82 — `callCyclesContaining` skipping single-node
  self-loop SCCs, the BFS already-visited branch inside a strongly
  connected diamond, the representative path when the lexicographically
  smallest member's back edge is a self loop, and the locked behavior
  that calls without `fromSymbol` never build adjacency out-edges (so no
  recursive entry arises).
  `test/references-edges.test.js` (12) lifts `references.js` branches
  91.33 → 95.03 — edges without a `symbols` key, reference sites without
  a line sorting as 0, Dart `hide` narrowing with its two-level fallback
  (star definitions, then empty set discarding the edge), wildcard edges
  with an empty `hidden` array still expanding, barrel attribution with
  same-barrel duplicate edges / bad edges / symbol-less edges / line-less
  edges, the `importDepthMax` clamping matrix ('x'/0/2.5/99/NaN), BFS
  edges without symbols counted with empty symbols, `referencesFor` with
  symbol-less matches / stopping after truncation / wildcard+direct
  merge de-duplication, and `topDependents` non-integer or negative
  limits.
  `test/tool-export-edges.test.js` (5) locks the export render bit
  without moving its branch figure (91.11) — the four output condition
  expansions (snapshot / snapshotError / aborted / failed items), another
  confirmation that V8 branch counting does not split ternary limbs.
  Whole-suite branches 92.07 → 92.1x with all nine gates green; no
  parser or schema change.

## [0.387.0] - 2026-12-04

### Changed

- **Branch-coverage batch six plus a structural-unreachability ledger
  (test-only)**: three new test files (29 tests, no product-code changes)
  and a new ceiling argument document.
  `test/sfc-edges.test.js` (13) lifts `sfc.js` branches
  92.31 → 100.00 — invalid inputs, same-line and multi-line script
  blocks, attribute-carrying open tags, CRLF/CR line-ending
  normalization, uppercase tags, unclosed blocks running to EOF, Astro
  frontmatter closed / unclosed / absent, leading blank lines not
  counting as a frontmatter delimiter, fully blank files, string
  `</script>` inside frontmatter not affecting script extraction, and
  multi-line script blocks after frontmatter.
  `test/prompts-edges.test.js` (8) lifts `prompts.js` branches
  90.41 → 95.00 — filtering of non-string and blank entries in
  `technologies` / `modules`, the project line without a tech-stack
  suffix, cycles lacking a `files` key reporting only the remaining
  count, non-array or too-short `sample` paths, symbol `endLine` of
  0 / negative / below `line` collapsing to a single line number, and
  `fenceLang` non-string inputs plus the `shell` → `bash` and
  `objc` → `objectivec` aliases.
  `test/graph-rank-edges.test.js` (8) locks behavior without changing
  `graph-rank.js` coverage (91.07) — the option fallback matrix
  (non-numeric damping/epsilon and non-integer maxIterations behave
  identically to the defaults), the limit cap at
  `MAX_CORE_FILES * 10` truncating a 120-node chain, the iteration cap
  at 1000 on a 200-node slow-converging chain (damping 0.99, spectral
  radius near 1), dangling mass equalization, and adjacency
  deduplication.
  `docs/coverage-ceiling.md` (new) records the structural-unreachability
  ledger: an A/B/C classification of the remaining branch gap (A =
  defensive defaults / algorithm-invariant guards / contract-guaranteed
  fields, B = reachable but cost-prohibitive such as DOM or subagent
  error paths, C = still worth testing), two first-hand offset-decoded
  evidence cases (`graph-rank.js` at 91.07 with six `Map.get() ?? 0`
  defaults plus three probe false positives, `call-insights.js` at
  85.83 dominated by Tarjan invariant guards), the two known V8
  coverage granularity traps, an estimated theoretical ceiling of
  94–95%, and the maintenance policy. Whole-suite branches
  92.02 → 92.06 with all nine gates green; no parser or schema change.

## [0.386.0] - 2026-12-04

### Changed

- **Branch-coverage batch five; whole-suite branches cross 92% (test-only)**:
  six new test files (41 tests, no product-code changes).
  `test/impact-edges2.test.js` (7) lifts `impact.js` branches
  87.21 → 91.57 — the risk-assessment caps per band and grade boundaries
  (critical 70, moderate 39/16, low 4), recommendation branches with the
  tests>5 truncation and short-sample path omission, the four
  confinement states, affected-doc card normalization (meta-title
  fallback to the path) and limit truncation, plus depth/limit clamping
  in `computeImpact` (99→3, 0→1, 2.7→default 2, limit 0→1, non-integer→50).
  `test/layers-edges.test.js` (6) lifts `layers.js` branches
  92.39 → 95.00 — layer normalization (backslashes, trailing slashes,
  duplicates, blank paths; paths are **not** deduplicated),
  `evaluateLayers` violation counting / whitelisting / same-layer edges,
  detail truncation, layer file stats, and `unknownRefs` including
  undefined core modules.
  `test/util-edges.test.js` (9) lifts `util.js` branches
  92.86 → 98.70 — cwdOf degrading to `process.cwd` on a throwing getter,
  locale resolution falling back to the first supported locale (`zh`),
  frontmatter encode/round-trip boundaries (version mismatch, no-version
  skip), `writeTextVerified` failure paths with the `(unknown)` label
  degradation, and `delayWithSignal`'s three states (no signal / already
  aborted / mid-await abort).
  `test/duplicates-edges.test.js` (6) lifts `duplicates.js` branches
  91.38 → 97.01 — option fallbacks, the default
  `DUPLICATE_WINDOW_LINES=8` window (blocks under 8 lines do not pair),
  malformed sources and over-limit files skipped, all-blank windows
  skipped, and already-scanned short files.
  `test/unused-exports-edges.test.js` (6) lifts `unused-exports.js`
  branches 92.98 → 98.39 — files with only unnamed incoming edges are
  skipped entirely (and do not enter the total), fallback vs effective
  caps, the default-export exclusion, detail ordering (line 0 first,
  then lexicographic), and malformed inputs.
  `test/complexity-edges.test.js` (7) lifts `complexity.js` branches
  91.67 → 96.30 — threshold/limit fallbacks for illegal values, branch
  counting (keywords plus `&&`/`||`), function-symbol filtering
  (non-function kinds, non-integer lines, endLine<line), burden
  accumulation with the average=0 fallback, sort tie-breakers
  (complexness desc, then path, then line), the 400-per-file and
  4000-total function caps, and guards for files without usable sources.
  Also clears all eight remaining lint warnings (seven inherited from
  earlier batches) — unused imports, an unused helper, an unused
  parameter, never-asserted counters and unused bindings — leaving
  `npm run lint` at 0 errors / 0 warnings. Whole-suite branches
  91.78 → 92.02 with all nine gates green; no parser or schema change.

## [0.385.0] - 2026-12-04

### Changed

- **Branch-coverage batch for the extract and context tools (test-only)**:
  two new test files (14 tests, no product-code changes).
  `test/tool-extract-edges.test.js` (6) lifts `tool-extract.js` branches
  86.43 → 90.73 — the render branch matrix (concurrency / retry / orphaned /
  failed / capped / per-locale switches), the card-protection pure functions,
  retry semantics (bad output then success counts one retry; an explicit
  subagent `skip` does not retry), the source-truncation prompt note for
  files over `MAX_SOURCE_CHARS`, and the bad-slug guard for purely
  non-ASCII file names.
  `test/tool-context-edges2.test.js` (8) lifts `tool-context.js` branches
  87.07 → 87.92 — the repo-map fallback (no anchors, no hit, edges present
  → static PageRank seeds) and its refusal when anchors were given, budget
  and limit clamping to the module constants, cycle rendering, the
  "source unreadable after indexing" disclosure, the usages=null key
  omission, and the render degradation matrix.
  Whole-suite branches stay at ~91.8 with all nine gates green; no parser
  or schema change.

## [0.384.0] - 2026-12-04

### Changed

- **Branch-coverage batch for the impact tool, hybrid search and call
  insights (test-only)**: four new test files (25 tests, no product-code
  changes). `test/tool-impact-render-edges.test.js` (8) and
  `test/tool-impact-args-edges.test.js` (5) lift `tool-impact.js` branches
  80.36 → 88.01 — every render branch driven through
  `tool.output.render` with forged values (symbol/call/cycle evidence,
  call-blast radius forms, direct vs transitive impacted entries, test
  confinement, early degradation, locale fallback, empty-state matrix),
  plus the depth/limit clamping (0/negative clamp to 1, non-numbers fall
  back), input normalization and locale request paths.
  `test/hybrid-search-edges2.test.js` (7) lifts `hybrid-search.js`
  branches 85.56 → 87.64 — document building guards (same-path
  concatenation, 600-char body cap, blank-text skip), degradation paths
  (no hit / punctuation-only / blank query), pagination defaults and the
  ranking semantics (short-document BM25 gain, symbol 分数→导出→行号
  ordering). `test/call-insights-path-edges.test.js` (5) covers oversized
  cycle representatives (empty path, full members), in-range ordered
  paths, the hub ≥2 caller threshold with the 3-sample cap, and
  `callCyclesContaining` guards. Whole-suite branches 91.51 → 91.77 with
  all nine gates green; no parser or schema change.

## [0.383.0] - 2026-12-04

### Changed

- **Branch-coverage batch for health, re-exports and architecture baseline
  (test-only)**: three new test files (27 tests, no product-code changes).
  `test/health-edges.test.js` (11) lifts `health.js` branches 94.44 → 99.07 —
  gap ordering tie-breaks and the 5-entry cap, card digest fresh/stale,
  citation-count normalization, every penalty cap (citation 40/20/20, hub
  8/15, layer 30, duplicate 20, complexity 20, cycle 60), the mutually
  exclusive wiki-issue chain, the 4-issue report cap, and the grade/score
  edge cases. `test/reexports-edges.test.js` (7) lifts `reexports.js`
  branches 89.95 → 93.07 — the Dart `part` union-find **path-compression
  loop** (only reachable with a depth-2 chain), malformed/self/part-less
  edge guards, single-member groups, `barrelFiles` dedupe, and the
  Python/JS/Rust/Go/Dart export-name semantics of `exportedNamesByFile` /
  `starExportedNamesByFile` / `wildcardImportedNamesByFile`.
  `test/arch-baseline-edges.test.js` (9) lifts `arch-baseline.js` branches
  93.94 → 94.76 — violation-fallback pair aggregation, cycle member
  filtering, unresolved dedupe, the `highTotal` fallback, defensive input
  normalization, and the score comparison branches. Whole-suite branches
  91.44 → 91.61 with all nine gates green; no parser or schema change.

## [0.382.0] - 2026-12-04

### Changed

- **Branch-coverage batch for impact architecture, cards args/render and
  citation drift (test-only)**: four new test files (35 tests, no
  product-code changes). `test/impact-architecture-edges.test.js` (10)
  lifts `impact-architecture.js` branches 84.62 → 100.00 — input
  normalization (no args / non-array fields), non-integer threshold
  fallback, cross-layer pair quadrants (changed side on `from`, duplicate
  bucket counting, both-changed / same-layer / unmatched-layer /
  non-impacted-other / malformed-edge guards), changed-layer dedupe,
  tie-count layer ordering, the 20-layer cap, and the hot-spot short
  circuit when a changed file is absent from the index.
  `test/tool-cards-args-edges.test.js` (6) and
  `test/tool-cards-render-edges.test.js` (10) lift `tool-cards.js`
  branches 89.29 → 93.72 — the full `resolveCardsArgs` clamping matrix
  (non-integer/zero/negative target·limit·offset·depth), transitive
  imports/dependents depth expansion over an `a → b → c` chain, and the
  render branch matrix (empty-state empty string vs `showing none`,
  pagination ranges by file count, the `formatEdgeEntries` depth ×
  symbols quadrants, usage/call-graph truncation and unreadable files,
  hybrid/locale-fallback/hint assembly).
  `test/citation-drift-edges.test.js` (9) lifts `citation-drift.js`
  branches 92.86 → 95.74 — option fallbacks (non-integer/zero/negative
  limits deep-equal the defaults), manifest field degradation (non-object
  digests, non-string slug/title, empty fingerprint values), absolute and
  Windows-drive unsafe paths, per-page issue grouping with source
  ordering, page/issue caps, and the `readText` throw path.
  Whole-suite branches 91.31 → 91.47 with all nine gates green; no parser
  or schema change.

## [0.381.0] - 2026-12-04

### Fixed

- **Symbol extraction: register Java/C# interface and abstract method
  signatures**: `public interface Opts { void run(); }` and
  `public interface Opts { void Run(); }` extracted no method symbol
  because the member matchers required a method body (`{` or `=>`). The
  signature's `run(` then became a module-level call site, and when `run`
  was uniquely defined in another file the resolver built a phantom
  cross-file edge (module → `b.java#run`, `fromSymbol: null`). The Java
  and C# member matchers now also accept the `;` terminator, and the Java
  symbol push uses line-local `endLine` for body-less signatures so
  `findBlockEnd` cannot overflow past the enclosing type. This closes the
  cross-language gap against TS (v0.380.0) and Kotlin/Scala/PHP, which
  already register interface methods. Constant fields, properties and
  events (no parentheses) are still not registered, and constructors
  (which always have bodies) are unaffected. Parser version 65 → 66
  (existing indexes rebuild once); AITester and skillspector indexes are
  byte-identical apart from the version bump (no Java/C# in those
  corpora). Seven regression tests in `test/symbols-java-csharp-iface.test.js`
  cover both languages, abstract methods, the constant/property guards
  and end-to-end `buildIndex` phantom-edge checks.

## [0.380.0] - 2026-12-04

### Fixed

- **Symbol extraction: register TypeScript interface/type method
  signatures**: `interface Opts { run(): void }` and
  `type Handler = { run(): void }` extracted no method symbol, so the
  signature's `run(` was picked up as a module-level call site — when `run`
  was uniquely defined in another file the resolver built a phantom
  cross-file edge. A cross-language check showed Kotlin, Scala and PHP
  already register interface methods (their signatures never produce call
  sites), while TS, Java and C# did not. `pushJsTypeDecls` now registers
  each signature in the interface/type body (including the opener-line
  single-line form and optional `run?()` methods) as a `method` symbol
  attributed to the declaration, which removes the phantom site through
  the existing defined-here set — the same mechanism Kotlin/PHP use.
  Plain properties, index signatures and `new (...)` call signatures are
  deliberately not registered, and signatures whose parameters contain
  function types are conservatively skipped. Parser version 64 → 65
  (existing indexes rebuild once); AITester and skillspector indexes are
  byte-identical apart from the version bump (no TS interfaces outside
  excluded `node_modules`). Six regression tests in
  `test/symbols-ts-signatures.test.js` cover multi-line and one-line
  interfaces, optional methods, type aliases, the property/`new` guard
  and an end-to-end `buildIndex` phantom-edge check.

## [0.379.0] - 2026-12-04

### Fixed

- **Symbol extraction: register one-line class methods**: the last sibling
  of the one-line compact-form defect family. `class A { run() { victim(); } }`
  extracted no method symbol and the definition line's `run(` signature
  became a phantom call site attributed to the module — when `run` was
  uniquely defined in another file the resolver built a phantom cross-file
  edge. Multi-line classes were correct because the block scanner walks
  each line, but a one-line class braces-balance on the opener line so the
  block loop never ran. `pushJsClassDecl` now also scans the opener line
  after the first `{` with `pushJsClassMethodsOnOpener` (brace-balancing
  over each body, class semicolon separators, bounded at 20 methods), and
  the inlined three-form method matcher is extracted into shared helpers
  (`matchClassMethodHead` / `pushJsClassMethod`) reused by both the
  block loop and the opener scan. Async methods, accessors and
  constructors on one line are now registered consistently with the
  multi-line form. Parser version 63 → 64 (existing indexes rebuild once);
  AITester and skillspector indexes are byte-identical apart from the
  version bump (no one-line classes in those corpora). Six regression
  tests in `test/symbols-oneline-classes.test.js` cover each form, the
  constructor multi/one-line consistency, a multi-line guard and an
  end-to-end `buildIndex` phantom-edge check.

## [0.378.0] - 2026-12-04

### Fixed

- **Symbol extraction: cover async, getter/setter and one-line `return`
  object-literal methods**: the v0.377.0 one-line fix closed the plain
  `const obj = { run() { … } }` case, but three sibling forms still missed
  the symbol table and each produced phantom call sites (and phantom
  cross-file edges when the name was uniquely defined elsewhere).
  `async run() { … }` only worked in multi-line literals because the
  declaration matcher happened to strip the `async` modifier; on the opener
  line the `async` prefix broke the method matcher entirely.
  `get x() { … }` / `set x(v) { … }` accessors were never extracted in
  object literals at all (single- or multi-line) while the class path
  supported them. `return { run() { … } }` on one line did not open an
  object context because the opener required the line to end with `{`.
  The method matcher now accepts an `async`/`get`/`set` prefix (the
  multi-line path is unaffected since its modifier is already stripped,
  and plain data properties such as `{ get: 1 }` still do not match), and
  the `return` opener accepts trailing content. Parser version 62 → 63
  (existing indexes rebuild once); AITester and skillspector indexes are
  byte-identical apart from the version bump (no object-literal forms in
  those corpora), and seven regression tests in
  `test/symbols-object-method-forms.test.js` cover each form, the phantom
  call-site removal, an end-to-end `buildIndex` phantom-edge check, and
  multi-line/data-property guards.

## [0.377.0] - 2026-12-04

### Fixed

- **Symbol extraction: register one-line object-literal methods and eliminate
  the resulting phantom call edges**: `const obj = { run() { victim(); } }`
  was half-parsed. Multi-line object literals (`const NAME = {` followed by
  method lines, supported since v0.308.0) worked, but the opener line's
  `{` onward was never scanned, so a one-line literal registered no method
  symbol **and** the definition line's `run(` signature was picked up as a
  call site — when `run` was uniquely defined in another file (for example
  `export function run` in `b.js`), the call resolver built a phantom
  cross-file edge `a.js(module) → b.js#run`. `extractJsLike` now walks the
  opener line after the first `{` with `pushJsObjectMethodsOnOpener`:
  methods are matched with the existing `matchObjectMethod` forms (shorthand,
  arrow and `name: function` properties), attributed to the enclosing
  variable, bodies are skipped via brace balancing so nested literals cannot
  be mis-attributed, and the scan is bounded at 20 methods. With the method
  in the symbol table the callgraph's defined-here set stops treating the
  signature as a call site, so both defects close with one fix. Parser
  version 61 → 62 (existing indexes rebuild once); symbol/call output is
  otherwise byte-identical on the AITester and skillspector corpora.
  Regression tests in `test/symbols-oneline-objects.test.js` cover symbol
  registration, multiple methods on one opener line, phantom-call-site
  removal and an end-to-end `buildIndex` check of the phantom edge.

## [0.376.0] - 2026-12-04

### Changed

- **Docs consistency: restructure the stale stage paragraphs and refresh the
  rolling docs**: both READMEs carried a ~3,000-word single-sentence "current
  stage" paragraph that stopped at v0.293.0 while the project is at v0.375.0.
  Rather than padding 82 more versions into an unmaintainable run-on, the
  paragraph is replaced by a stable capability summary plus pointers to
  CHANGELOG.md (the complete version-by-version record), docs/coverage.md
  (plan-to-implementation audit) and docs/compatibility.md (asset versions and
  read compatibility) — the summary carries no version literal, so it cannot
  go stale with releases. `docs/coverage.md` fixes `INDEX_SCHEMA_VERSION=9`
  → 10 and gains two rolling rows (the v0.370/v0.371 extraction-truth fixes
  and the v0.372–v0.375 branch-coverage batches; the audit previously stopped
  at v0.354.0). `docs/compatibility.md` documents parser versions v59–v61
  (Verilog `macromodule` matching, string-literal-aware require/import
  extraction, the cross-line string/comment masking state machine and the
  multi-line statement join tightening), keeping the authoritative
  index-read-compatibility table current. The docs-consistency guard
  (`test/docs-consistency.test.js`) caught a wording drift in the rewrite
  (it requires the exact `47-language indexing` / `零依赖符号索引、47 语言`
  patterns) and is green after the fix; all nine gates stay green with no
  product-code changes.

## [0.375.0] - 2026-12-04

### Changed

- **Branch-coverage batch for the cards search paths and citation digests
  (test-only)**: `test/tool-cards-edges.test.js` (10 tests, no product-code
  changes) lifts `tool-cards.js` branches 85.92% → 89.29% and functions
  89.47% → 91.23% by covering the three previously untested execute paths:
  `target=docs` BM25 hits with the empty-query hint, `target=all` combined
  symbol and document totals, `hybrid=true` reranking (including the empty
  query that leaves hybrid off and the kind/lang/module filter pass-through),
  docs pagination with limit/offset, `includeMemory` accepted-memory filtering
  by title/tags/body (match, miss, and empty query) with the path field, the
  session-locale fallback hint, `presentResult` summaries (symbols, zero-hit
  docs, unindexed fallback), and `presentCall` rawInput defaults.
  `test/citation-digest-edges.test.js` (2 tests) lifts
  `citation-digest.js` branches 85.71% → 100% (lines/branches/functions) with
  null text, string and fractional line numbers, a non-integer end falling
  back to the start, and `citationDigest` falling back to a full-text digest
  for non-integer starts. Repo-wide coverage stays at lines 99.36% /
  branches 91.24% / functions 97.60%; the full suite grows 1329 → 1341 and
  lint, both typecheck configs, the secret scan, `verify:arch`, `verify:wiki`
  and `verify:bench` stay green.

## [0.374.0] - 2026-12-04

### Changed

- **Branch-coverage batch for context packing, module grouping and memory
  entries (test-only)**: three new test files (19 tests, no product-code
  changes). `test/context-edges.test.js` (9 tests) lifts `context.js`
  branches 82.95% → 95.16% with term extraction guards (null query, duplicate
  tokens, 12-token cap), symbol anchor guards (index without files, null or
  whitespace inputs, same-file overload dedup across the smallest-line,
  zero-line-replaced, and valid-line-kept branches), rank input guards
  (non-array paths, non-string document paths, null query, missing files,
  null file rows), limit clamping (>12 caps at 12, 0 rises to 1), the
  full-query path-substring bonus, line-less symbol name tie-breaks, snippet
  parameter clamping (`endLine` non-integer resolves to `line + 20`, `maxLines`
  1 rises to 10), budget clamping (min 2000 / max 40000) with empty sections
  omitted, document snippet defaults, and the all-snippets-overflow source
  fallback that clips the first block and counts the rest as omitted.
  `test/modules-edges.test.js` (5 tests) lifts `modules.js` branches
  84.21% → 100% (lines/branches/functions) with empty path-segment
  normalization, trailing/leading slashes, non-string inputs, `maxDepth`,
  parent-module traversal, root-first sorting, summarize guards (null inputs,
  unindexed endpoints falling back to `moduleOf`, missing `module` field,
  same-count same-source destination tie-break) and build guards (pathless
  rows, non-array symbols counted as 0, levels past `maxDepth` not created).
  `test/memory-edges.test.js` (5 tests) lifts `memory.js` branches
  87.27% → 100% with non-markdown, subdirectory and bad-frontmatter entries
  skipped, frontmatter field defaults (title falls back to slug, unknown
  status normalizes to pending, optional keys omitted when absent), status
  filtering, the `path` metadata written into the JSON frontmatter, and
  `setMemoryStatus` returning null for unparseable entries without overwriting
  them. Repo-wide coverage rises branches 90.98% → 91.22% (lines 99.37% /
  functions 97.56%); the full suite grows 1310 → 1329 and lint, both typecheck
  configs, the secret scan, `verify:arch`, `verify:wiki` and `verify:bench`
  stay green.

## [0.373.0] - 2026-12-04

### Changed

- **Branch-coverage batch for hybrid search, call insights and import
  provenance (test-only)**: three new test files (18 tests, no product-code
  changes). `test/hybrid-search-edges.test.js` (3 tests) lifts
  `hybrid-search.js` branches 80.95% → 85.39% with the null-index and
  document-array guards, `kind` + `parent` summary composition, line-less
  symbols in ranking, and the path-localeCompare tie-break when two files tie
  on the same best symbol score. `test/call-insights-edges.test.js`
  (6 tests) lifts `call-insights.js` branches 81.73% → 85.71% with non-array
  and malformed call rows, explicit insight limit overrides (valid values
  apply, 0/-1 fall back to defaults), a self-recursive node that also sits in
  a two-member cycle (the BFS self-loop skip), same-size cycle groups and
  same-caller-count hubs falling back to path-then-symbol ordering, multiple
  recursive functions in one file, and `callCyclesContaining` with non-array
  or malformed targets plus an explicit limit.
  `test/import-provenance-edges.test.js` (9 tests) lifts
  `import-provenance.js` branches 83.52% → 97.66% with path-segment edges
  (src/lib second level, `.pyi` suffix stripping, empty first segment), the
  language guard (ruby skipped) and malformed imports/edges, relative/dot/star
  imports staying internal, JS accepting only the `node:` prefix, side-effect
  imports binding the module object, star imports binding no name, malformed
  aliases, dotted module bases resolving via the imported top segment, a
  10-deep inheritance chain past the 8-level backtracking cap, cyclic local
  inheritance, and `inheritanceByFile` guards. Repo-wide coverage rises
  branches 90.84% → 90.96% (lines 99.35% / functions 97.52%); the full suite
  grows 1292 → 1310 and lint, both typecheck configs, the secret scan,
  `verify:arch`, `verify:wiki` and `verify:bench` stay green.

## [0.372.0] - 2026-12-04

### Changed

- **Branch-coverage batch for the impact and context tools (test-only)**:
  `test/tool-impact-edges.test.js` (13 tests, no product-code changes) lifts
  `tool-impact.js` branches 71.17% → 80.36% by walking the other side of guard
  and rendering branches: the ctx-without-fs rejection, explicit and
  whitespace-only `root`, ambiguity downgrade hint with candidates, explicit
  locale (`explicit` vs `fallback`), `includeDocs=false`, `depth`/`limit`
  clamping disclosure (non-number falls back, out-of-range clamps, limit shows
  "showing N of M"), module-level call sites rendering `(module → …)`, affected
  tests at 2 hops, unresolved symbols (`(none resolved)` plus
  `Unmatched symbols:`), cycle display for a 2-member ring (3-step sample
  route) versus a 4-member ring (`(+1)` hidden members), string-form `paths`,
  `presentCall` string inputs, risk lines without scoring factors, and an
  empty call-blast radius. `test/tool-context-edges.test.js` (12 tests) lifts
  `tool-context.js` branches 76.98% → 87.07% with the ctx-without-fs
  rejection, explicit/blanks `root`, paths-only task label, explicit locale,
  character-budget truncation flags, unmatched anchors refusing the repo-map
  fallback, the no-edge single-file repo where the repo-map fallback is
  unreachable (covering the `(index.edges ?? []).length > 0` guard), string
  `paths`/`symbols` splitting, `presentCall` defaults and string inputs,
  ambiguous anchor warnings, usage-scan disclosure of symbols skipped by the
  5-symbol cap, and per-symbol site truncation. Repo-wide coverage rises
  branches 90.53% → 90.84% (lines 99.37% / functions 97.49%); the full suite
  grows 1267 → 1292 and lint, both typecheck configs, the secret scan,
  `verify:arch`, `verify:wiki` and `verify:bench` stay green.

## [0.371.0] - 2026-12-04

### Fixed

- **Comment-aware and cross-line masking for require/import extraction**:
  `jsRequireRecords` in `deps.js` only masked single-line string literals, so
  `require(...)`/`import(...)` inside `//` line comments, same-line or
  multi-line `/* … */` block comments, and multi-line template-literal
  continuation lines were still recorded as real imports (JSDoc references
  like `@param {import('./deps.js').ImportInfo}` produced 20 false import
  records and 14 duplicate edge instances in this repo's own index). The
  masking is now one character-level state machine (`maskJsCodeSpans`)
  carrying `{quote, inBlock}` state across lines, and `extractJsImports`
  pre-scans the file so statement skipping cannot desynchronize the state.
  Also fixed an over-eager multi-line statement joiner: the head regex
  `/^\s*(?:import|export)\b/` plus a trailing `{` also matched
  `export class X {` / `export function f() {`, folding function bodies into
  "statement text" so a `require(...)` inside them was recorded twice with
  the line number misattributed to the declaration head; only named
  import/export heads (`import {` / `import x, {` / `import type {` /
  `export {` / `export type {`) are joined now. `INDEX_PARSER_VERSION` bumps
  60 → 61. Regression coverage in `test/deps.test.js` (3 new tests). The
  architecture gate initially failed because the new state machine reached
  function complexity 15 (baseline 14); rather than regenerating the
  baseline, the dispatch was simplified (a `Set` lookup replaces chained
  comparisons, comment prefix detection uses nested `if`), keeping max
  complexity at 14 with zero high-complexity functions. Repo imports
  885 → 865 and edges 479 → 465 with no unique edge lost; the full suite
  grows 1263 → 1267 and repo-wide coverage stays at lines 99.34% /
  branches 90.46% / functions 97.41%; lint, both typecheck configs, the
  secret scan, `verify:arch`, `verify:wiki` and `verify:bench` stay green.

## [0.370.0] - 2026-12-04

### Fixed

- **String-literal-aware require/dynamic-import extraction**: `jsRequireRecords`
  in `deps.js` ran its `require(...)` / `import(...)` regexes over raw source
  lines, so `require('./cjs')`, `await import('./dyn')` and `@import("util.zig")`
  written inside string literals (documentation examples, test fixtures) were
  recorded as real imports and surfaced as false unresolved relative imports in
  the architecture report. Extraction now masks string-literal content
  length-preservingly (quotes kept, escapes two-chars wide) before matching the
  keyword position, then reads the specifier from the same offset range of the
  raw line. The dynamic-import regex also drops `\b` in favor of a `@`-aware
  lookbehind so Zig/CSS-style `@import("x.zig")` is never treated as a JS
  dynamic import (`\b` holds between `@` and `i`). `INDEX_PARSER_VERSION` bumps
  59 → 60 so existing indexes are fully re-parsed instead of reusing stale
  per-file import caches; the version-history comment also records the
  previously undocumented v59 (Verilog macromodule). Regression coverage in
  `test/deps.test.js` (2 new tests). The local architecture baseline now
  reports 0 unresolved imports (was 5); the full suite grows 1261 → 1263 and
  repo-wide coverage stays at lines 99.35% / branches 90.49% / functions
  97.41%; lint, both typecheck configs, the secret scan, `verify:arch`,
  `verify:wiki` and `verify:bench` stay green.

## [0.369.0] - 2026-12-04

### Changed

- **ignore + tool-edit edge-path batch (test-only)**: both modules reach
  100% line coverage with `test/tool-edit-ignore-edges.test.js`
  (7 tests, no product-code changes). `ignore.js` 92.77% → 100%
  (double-star without trailing slash, `?` single-char wildcard, empty
  and slash-containing character classes degrading to literals, and
  `loadIgnoreRules` recording a warning for non-ENOENT failures) and
  `tool-edit.js` 92.31% → 100% (the unslugifiable pure-non-ASCII path
  guard plus the two update-time corruption paths where a card becomes
  unreadable or gains unusable frontmatter between enumeration and
  re-read, covered by a call-counting read fault). Repo-wide coverage
  now lists nine modules at 100% lines
  (knowledge/impact/deps/memory/sfc/ignore/tool-edit plus the earlier
  batches); the full suite grows 1254 → 1261 and repo-wide coverage
  stays at lines 99.35% / branches 90.47% / functions 97.41%; lint,
  both typecheck configs, the secret scan, `verify:arch`, `verify:wiki`
  and `verify:bench` stay green.

## [0.368.0] - 2026-12-04

### Changed

- **Analysis-layer edge-path batch (test-only)**: five more modules reach
  100% line coverage with `test/analysis-edge-paths.test.js` (12 tests, no
  product-code changes). `knowledge.js` 94.67% → 100% (wiki page loading
  through `readWikiDocuments`, unreadable-page degradation, directory
  listing failure, unreadable knowledge card skip), `impact.js` 98.08% →
  100% (absolute path outside root falling back to basename match, empty
  input, basename ambiguity, `path#` symbol input with empty name),
  `deps.js` 99.78% → 100% (GDScript triple-quote strings keeping `#` out
  of comment stripping), `memory.js` 98.97% → 100% (memory listing
  degradation on directory failure) and `sfc.js` 98.37% → 100% (Astro
  single-line `<script>` after frontmatter); plus `git.js` 97.22% →
  98.15% (ref not found in packed-refs), `duplicates.js` 98.30% → 99.57%
  (files beyond `maxFiles` skipped and counted) and subprocess coverage
  of the direct-execution entry guards of `scripts/bench.mjs` /
  `scripts/verify-bench.mjs`. The full suite grows 1242 → 1254 and
  repo-wide branch coverage 90.24% → 90.46% (lines 99.18% → 99.30%,
  functions 97.41%); lint, both typecheck configs, the secret scan,
  `verify:arch`, `verify:wiki` and `verify:bench` stay green.
  Reachability assessments documented in the decision log: the remaining
  uncovered lines are benchmark self-check throws
  (`bench.mjs`/`verify-bench.mjs` drift guards, reachable only with a
  broken engine), `check-coverage.mjs` `main()` (spawning the test suite
  from inside the suite recurses — structurally untestable),
  `bench-report.mjs` `main()` (writes the committed benchmark document
  and reruns the heavy bench), `git.js` outer catch (all fallible reads
  are already wrapped), and `duplicates.js` sort tie-break (two distinct
  windows cannot share a file and start position).

## [0.367.0] - 2026-12-04

### Changed

- **Client render-branch batch (test-only)**: `client.js` line coverage
  99.54% → 99.93% (85.82% → 87.53% branches, 94.53% → 94.99% functions;
  only four lines remain, see below) with
  `test/client-render-branches.test.js` (4 tests, no product-code
  changes). The suite covers the detail-panel truncation hints for
  imports, dependents and symbol references beyond 8 entries, the empty
  card-body summary fallback, the copy-path success state (clipped
  `navigator.clipboard` stub), the detail auto-scroll (`scrollIntoView`
  stub), the tag-filter chip selection and clear button, the Wiki tab's
  module group heading (manifest `module` field), the no-match empty
  state, the memory-panel empty state, and the mermaid `graph TD`
  back-edge geometry (cycle `a → b → a`) rendered from a Markdown fence.
  The batch also repairs shared `test/lib/dom-harness.mjs`:
  `react-dom/client` is now imported dynamically only after the jsdom
  globals exist, because react-dom evaluates `canUseDOM` at module load
  — importing it before jsdom was up made controlled text inputs fall
  back to the IE `attachEvent` polyfill path (which jsdom does not
  implement), so no text input `onChange` could ever fire in the client
  test harness. All 77 existing client DOM tests stay green.
  Uncovered lines 2898-2899 and 2902-2903 (`guard`'s async-rejection
  and sync-throw branches) are documented as unreachable: every wrapped
  handler is a synchronous `setState` wrapper that can neither throw nor
  return a thenable through the current UI. The full suite grows
  1238 → 1242 and repo-wide branch coverage 90.18% → 90.36% (lines
  99.15% → 99.18%, functions 97.34% → 97.41%); lint, both typecheck
  configs, the secret scan, `verify:arch`, `verify:wiki` and
  `verify:bench` stay green.

## [0.366.0] - 2026-12-03

### Changed

- **Client data-layer and fault-path batch (test-only)**: `client.js`
  branch coverage 82.89% → 85.82% (98.32% → 99.54% lines, 93.39% →
  94.53% functions) with `test/client-fault-paths.test.js` (13 tests,
  no product-code changes) and two additive helpers in the shared
  `test/lib/dom-harness.mjs` (the sidebar icon component is now
  reachable, and `tt` can be overridden per mount). The suite drives the
  data-layer fallbacks with a custom fake remote and real React mounts:
  the sidebar `RepoWikiIcon` SVG, a JSON read that never reaches EOF
  (`workspace-file/too-large`), a missing `workspaceFiles` contract,
  a `crypto.subtle.digest` failure degrading the wiki signature to an
  empty string, wiki and memory locale directories whose listing flaps
  on the second call, wiki pages with malformed frontmatter, unreadable
  pages and subdirectory recursion, memory cards with malformed
  frontmatter or failed reads, an architecture baseline file without a
  `cycles` array, overview rows whose `sessionIds` getter throws, and a
  workspace-list subscription push. Interaction coverage includes the
  equal-length dual-cycle tie-break (`a→b→a` vs `a→c→a`) with the cycle
  badge rendered in list view, sort-by-title and sort-by-updated
  comparators, a reload with no workspace selected, and a stale
  language filter reset when switching to a workspace that lacks the
  language. The full suite grows 1225 → 1238 and repo-wide branch
  coverage 89.9% → 90.18%, crossing 90% for the first time
  (lines 99.00% → 99.15%, functions 97.15% → 97.34%); lint, both
  typecheck configs, the secret scan, `verify:arch`, `verify:wiki` and
  `verify:bench` stay green.

## [0.365.0] - 2026-12-03

### Changed

- **Indexer infrastructure-path batch (test-only)**: `indexer.js` line
  coverage 99.38% → 99.93% (86.39% → 87.51% branches, 96.64% → 97.65%
  functions; only three defens lines remain, see below) with
  `test/indexer-infra-paths.test.js` (8 tests, no product-code changes).
  The suite covers the JS package-export map variants (conditional
  `exports` without subpath keys, string `exports`, export targets whose
  files are missing so `tryExportTargets` and `packageFallbackTarget`
  exhaust through `main`/`src/index`/`index` fallbacks), the tsconfig
  alias paths where no pattern matches (loop exhaustion) plus the exact
  non-wildcard key and the wildcard target miss, both falling back to
  `baseUrl`, the setuptools `where = ["libs"]` pyproject import root,
  and two fault-injection paths via wrapped fake-fs: a directory whose
  `listDir` throws is skipped quietly by `walk`, and a manifest whose
  `readText` throws is recorded as `null` by `readManifestTexts` without
  blocking the index. The full suite grows 1217 → 1225 and repo-wide
  branch coverage 89.71% → 89.87% (lines 98.95% → 99.00%, functions
  97.04% → 97.15%); lint, both typecheck configs, the secret scan,
  `verify:arch`, `verify:wiki` and `verify:bench` stay green.
  Uncovered lines 3221 (`rustRootEntry` miss — crate roots are only
  built from directories that contain `lib.rs`/`main.rs`, so the entry
  lookup cannot miss) and 3235-3236 (`rustRootExportNames` null-symbol
  guard — unreachable through the index pipeline) are documented as
  unreachable defences rather than forced into coverage.

## [0.364.0] - 2026-12-03

### Changed

- **Language-import resolver contract batches A + B (test-only)**:
  `indexer.js` branch coverage 83.40% → 86.51% (98.46% → 99.43% lines)
  with 21 tests across two suites and no product-code changes.
  `test/indexer-resolvers-a.test.js` (11 tests) drives the F# (`open`
  segment fallback), Perl (`use`/`require` over `lib/` roots and the
  script directory), Tcl (`source`), Nix (`import` incl. directory
  `default.nix`), Pascal (`uses` unit-name map, `in 'path'` path form,
  illegal name guard), Shell (`source`/dot), R (`source`), Julia
  (`include` with `.jl` completion), Nim (`import` over `src/` roots,
  `std/` guard), Solidity (relative `import` with `.sol` completion,
  npm guard) and PowerShell (`using module` with `.psm1`) resolvers;
  `test/indexer-resolvers-b.test.js` (10 tests) drives HCL
  (`module source` → directory `main.tf`), Clojure (`ns :require` over
  `src/` roots), Erlang (`-include` over `include/` roots), Java
  (static-import segment fallback to the class), Godot (`preload`
  relative and `res://`), Ruby (`require_relative` with
  `.rb`/`index.rb`), Verilog (`` `include ``) and Rust (`mod` file and
  directory conventions, root crate with a top-level `main.rs`, and a
  named crate whose entry fallback exhausts). Each fixture combines a
  resolving import with a missing target and a rejected guard case
  (absolute path, `..` escape, external package, `std/`, `res://`
  misuse), asserting the same contract: resolving imports produce
  edges, everything else conservatively returns null without throwing
  or creating spurious edges. The full suite grows 1196 → 1217 and
  repo-wide branch coverage 89.37% → 89.75% (lines 98.87% → 98.96%,
  functions 97.04%); lint, both typecheck configs, the secret scan,
  `verify:arch`, `verify:wiki` and `verify:bench` stay green.

## [0.363.0] - 2026-12-03

### Changed

- **Scanner fallback-tail batch (test-only)**: `symbols.js` reaches **100%
  line coverage** and 96.04% branches (99.72% → 100% lines, 95.49% →
  96.04% branches, 100% functions; the uncovered-line list is now empty)
  with `test/symbols-fallback-tails.test.js` (11 tests, no product-code
  changes). The suite triggers the post-loop `return` fallback of every
  scanner whose search target can be exhausted: a Nim `type` block whose
  last member never dedents (`nimBlockEnd`), Ada headers with no `is` or
  `;` in the 20-line window and a record type without `end record;`
  (`adaHeaderEnd` / `adaRecordEnd`), a single-line Ada body
  (`procedure P is begin null; end P;`), a Verilog header with no
  terminating `;` (`verilogTerminator`), a pending Verilog `function`
  closed by the next subprogram declaration (`closeVerilogPendingSub`),
  an ObjC `@property` with no `;` and a method with neither `;` nor `{`
  within their windows (`objcDeclarationEnd` / `objcMethodRange`),
  unterminated plain strings in OCaml / Haskell / Nix, a Haskell value
  definition starting with a definition keyword (`type role = Int`) and
  an unrecognised top-level line (`deriving instance Eq A`), and a
  MATLAB quote preceded only by whitespace (transpose-detection loop
  exhausted) opening an unterminated string. Each asserts the same
  contract: no throw, range falls back to the start line or end of file,
  surviving symbols still register. The full suite grows 1185 → 1196 and
  repo-wide branch coverage 89.32% → 89.37% (lines 98.82% → 98.87%,
  functions 97.04%); lint, both typecheck configs, the secret scan,
  `verify:arch`, `verify:wiki` and `verify:bench` stay green.

## [0.362.0] - 2026-12-03

### Changed

- **Truncated-source contract batch (test-only)**: `symbols.js` branch
  coverage 93.95% → 95.49% (99.05% → 99.72% lines, 100% functions) with
  `test/symbols-truncated.test.js` (20 tests, no product-code changes).
  The suite drives every block-end / quote scanner's "open to end-of-file"
  fallback path with truncated fixtures instead of complete sources:
  JavaScript unclosed brace and unclosed string, a Python signature whose
  41-line parameter list exhausts the 40-line bracket-balance window,
  Scala 3 indented body without a closing dedent, Elixir / Lua / Zig /
  Gleam unclosed blocks, a Clojure form with an unbalanced paren,
  Pascal / VB.NET / Tcl unclosed declarations, an Ada package without a
  matching `end` plus the single-line expression function
  `is (…)`, an ObjC `@implementation` without `@end`, a MATLAB function
  without `end` (leading apostrophe not treated as transpose),
  unterminated strings in Julia / Nim / Solidity / HCL / Nix / GDScript /
  PowerShell / Perl / Erlang, a Nix unterminated block comment and
  indented `'''` string, and Solidity top-level free functions, Fortran
  bare `type Point`, Haskell class-internal associated type synonyms,
  the Erlang `$0` char literal, a C++ `typedef struct` closed without an
  alias, and a bodyless Verilog `function f;` — all asserting the
  extractors keep registering the surviving symbols without throwing or
  producing out-of-range spans. A `no-regex-spaces` regex in
  `test/symbols-mask-edges.test.js` is rewritten with an explicit `{2}`
  count. The full suite grows 1165 → 1185 and repo-wide branch coverage
  88.95% → 89.32% (lines 98.69% → 98.82%, functions 97.04%); lint, both
  typecheck configs, the secret scan, `verify:arch`, `verify:wiki` and
  `verify:bench` stay green.

## [0.361.0] - 2026-12-03

### Changed

- **Language-parser edge batches: Solidity, Groovy, HCL, Haskell, Shell,
  Kotlin, Julia, Nim (test-only)**: `symbols.js` branch coverage
  92.93% → 93.95% (98.22% → 99.05% lines, 100% functions) with three
  suites and no product-code changes —
  `test/symbols-solidity-edges.test.js` registers `modifier` members,
  user-defined value types (`type Wei is uint256;`), `error` declarations
  and `receive`/`fallback` specials, and checks that a cross-line
  `/* … */` block comment does not break member scanning;
  `test/symbols-mask-edges.test.js` drives the exported masking state
  machines: Groovy cross-line block comments, triple-quote strings with
  escapes, unterminated plain strings, an HCL cross-line block comment,
  Haskell character literals (escape, close, unterminated cross-line) and
  Shell double-quote backslash escapes with unterminated quote
  continuation; `test/symbols-lang-edges-3.test.js` covers Kotlin
  `constructor` members with access modifiers and multi-line signatures,
  Julia `export` comma continuation, and Nim triple-quote strings spanning
  lines plus blocks that extend to end-of-file. The full suite grows
  1151 → 1165 and repo-wide branch coverage 88.76% → 88.95%
  (lines 98.68%, functions 97.04%); lint, both typecheck configs, the
  secret scan, `verify:arch`, `verify:wiki` and `verify:bench` stay green.

## [0.360.0] - 2026-12-03

### Changed

- **Language-parser edge batches: C++, Julia, Lua, Python, Scala (test-only)**:
  `symbols.js` branch coverage 92.16% → 92.93% (98.22% lines, 99.44%
  functions) with five focused suites and no product-code changes —
  `test/symbols-cpp-edges.test.js` (5 tests) drives `cppTerminator`'s
  state machine (a string containing `{` in a member-initializer list, a
  trailing `//` comment with the body on the next line, `;`-terminated
  prototypes ending on the declaration line, out-of-line qualified
  constructors `Outer::Outer()` attributing to the class, bare non-ctor
  calls never registering, and the 60-line terminator window refusing an
  oversized signature), `test/symbols-julia-edges.test.js` covers the
  dotted short-function form (`Base.show(io, x) = …` → method with
  `parent` and not exported), `test/symbols-lua-edges.test.js` covers the
  undotted assignment-function form (`handler = function … end` →
  function, `local … = function` not exported),
  `test/symbols-python-edges.test.js` covers multi-line `__all__`
  continuation joining with the 20-line cap semantics (in-window names
  collected, out-of-window not), and `test/symbols-scala-edges.test.js`
  covers multi-line declaration headers containing escaped strings,
  in-string braces and trailing `//` comments without misjudging the
  terminator. The full suite grows 1140 → 1151 and repo-wide branch
  coverage 88.54% → 88.78% (lines 98.54%, functions 96.97%); lint, both
  typecheck configs, the secret scan, `verify:arch`, `verify:wiki` and
  `verify:bench` stay green.

## [0.359.0] - 2026-12-03

### Changed

- **Language-parser edge batches: F#, Pascal, GDScript (test-only)**: the
  symbol extractor's branch coverage goes 90.89% → 92.16% (97.19% → 98.05%
  lines, 98.32% → 99.44% functions) with three focused suites and no
  product-code changes — `test/symbols-fsharp-edges.test.js` (11 tests)
  drives the exported `fsharpScan` masking state machine (preprocessor
  directives, nestable `(* … *)` block comments across lines, triple-quote
  strings, escape-aware plain strings with unterminated continuation,
  `//` truncation) and the `extractFsharp` symbol forms (single-line
  `interface … end`, explicit `class … end` block range, single-line record
  closing at `}`, whole-file `module X` without `=`, nested `module X =`,
  and `override`/`default` member attribution);
  `test/symbols-pascal-edges.test.js` (5 tests) covers the exported
  `pascalScan` multi-line `{…}` / `(*…*)` comments, unterminated string
  continuation and `//` line comments, plus nested-type `parent`
  attribution, qualified routines and top-level implementation-section
  functions; `test/symbols-gdscript-edges.test.js` (2 tests) covers classes
  nested inside a class body (with `parent` on the nested class and its
  signal/var/const/enum members), `_`-prefix private visibility for class
  names and signal/const/enum, and braceless single-line enums. Along the
  way the suites document two intentional extractor semantics: a container
  is popped on its end line (so a trailing member must not be the block's
  last line to keep its `parent`), and single-line type declarations never
  register members written on the declaration line itself. The full suite
  grows 1122 → 1140 and repo-wide branch coverage 88.33% → 88.62%
  (lines 98.51%, functions 96.97%); lint, both typecheck configs, the
  secret scan, `verify:arch`, `verify:wiki` and `verify:bench` stay green.

## [0.358.0] - 2026-12-03

### Fixed

- **`buildCallEdges` no longer crashes on malformed index file entries**:
  `collectInheritanceCandidates` and `collectClassNamesAndPaths` iterated
  `index.files` without the null/type guard that the main loop,
  `buildCallDefinitions` and `buildReceiverOriginsTable` already apply, so a
  single `null` (or non-string-`path`) entry in an untrusted or stale index
  aborted call-graph construction with a `TypeError`. Both table builders
  now skip invalid entries with the same guard, keeping call-graph analysis
  degradable on corrupted indexes instead of failing outright (regression
  covered by the new boundary suite).

### Changed

- **Call-graph query and edge-builder boundary suite (test-only)**:
  `callgraph.js` branch coverage 91.89% → 94.34% (99.41% lines, 100%
  functions) via `test/callgraph-boundaries.test.js` (13 tests) with no
  further product-code changes: `callersFor`/`calleesFor`/`collectCallGraph`
  tolerate non-array inputs and default missing `fromSymbol` (empty string =
  module top-level) and non-integer lines (0), skip edges with non-string
  `to`/`toSymbol`, bound results at `MAX_CALL_EDGES_PER_QUERY` (callees side
  and the `truncated` flag), and `collectCallGraph` reports `skipped` over
  non-array symbol lists. `buildCallEdges` is checked against non-array
  `files`, null/non-string-path entries, the 20,000 call-edge total cap
  (unbounded stale indexes cannot exhaust memory), and the diagnostics
  collector's missing-`lang` default. `buildImportBindings` skips non-array
  edges and edges with non-string `from`/`to`. The full suite grows
  1109 → 1122 and repo-wide branch coverage 88.13% → 88.29%
  (lines 98.36%, functions 96.82%); lint, both typecheck configs, the
  secret scan, `verify:arch` and `verify:bench` stay green.

## [0.357.0] - 2026-12-03

### Changed

- **repowiki-generate render matrix and synthesis defenses (test-only)**: the
  generate tool's branch coverage goes 84.04% → 92.47% (99.71% lines) with a
  dedicated suite (`test/tool-generate-branches.test.js`, 15 tests) and no
  product-code changes. The pure `output.render` matrix covers the
  skip-fresh citation-digest states (missing digests, fully verified,
  partial with reason counts), the generated-report sub-lines (retries,
  failed pages, renamed slugs, orphaned pages, prompt truncation, citation
  drift, the untracked-citation note with and without reasons, cancellation
  and the multi-locale per-line summary) and the hint fallbacks.
  `sanitizeSources` is unit-checked for non-array input, non-string/empty/
  overlong/backtick-wrapped entries, duplicates, the per-section cap and
  unknown paths. `execute` defenses run against real fixtures: a missing or
  invalid-JSON architecture baseline and a deleted cited source file (the
  deterministic architecture page is still generated), a hand-written card
  whose frontmatter lacks `sourceDigest`/`tags`, a subagent page without
  `sections`, a subagent result without `stopReason` (empty-result path via
  a card-only project without an index), an activation that throws an error
  without a message (`unknown error` diagnostic while the architecture page
  still generates), a cancellation arriving during synthesis (no pages
  written, orphaned pages not inferred, actionable re-run hint), a wiki
  locale directory replaced by a file (per-page write failures plus the
  manifest failure recorded as `_index.json`), and a manifest whose
  digests match but whose architecture page is missing (no fresh
  short-circuit; the page is restored). The full suite grows
  1094 → 1109 and repo-wide branch coverage 87.93% → 88.11%
  (lines 98.34%, functions 96.78%); lint, both typecheck configs, the
  secret scan, `verify:arch` and `verify:wiki` stay green.

## [0.356.0] - 2026-12-03

### Changed

- **repowiki-status render matrix and diagnostic defenses (test-only)**: the
  status tool's branch coverage goes 87.04% → 94.59% (100% lines) with a
  dedicated suite (`test/tool-status-branches.test.js`, 22 tests) and no
  product-code changes. The pure `output.render` path is exercised through a
  synthetic-value matrix: locale fallback annotation, the `Index:` line
  combinations (missing schemaVersion, INCOMPATIBLE, parser version
  presence, skipped and untrusted index counts), call-graph unavailability,
  call-insights hub/cycle/recursive folding (including the member-list
  fallback when a call cycle's route is elided), broken-citation totals with
  bounded pages, citation range/drift summaries (empty state, example and
  unchecked counts), citation-digest coverage with all four reason counts and
  the per-page example, docs-coverage stale/largest-gap, health issues, plan
  error, git detached/non-repository, module dependency/coupling empty
  states, import-cycle folding with representative routes, fan-in/PageRank
  rows, complexity high-burden line, unresolved/duplicate/layer empty and
  example states, the five architecture-baseline shapes (missing, unusable
  error, unusable shape, OK with/without fixed findings, regression),
  unused-export candidates and warning folding. The `execute` defensive
  edges are driven by malformed-asset fixtures: a `knowledge/_index.json`
  `lastRun` with illegal fields (shapeLastExtract defaults), a wiki manifest
  whose `pages` carry non-string slug/path and non-array `sources`/`sections`,
  absolute/escaping cited paths that are never probed, non-integer or absent
  `lines` in index files, a crafted legacy index without `edges`/`calls`
  beside a broken-JSON architecture baseline, a plan referencing an unknown
  layer, and a manifest citing 201 paths to exhaust the 200-probe existence
  cap (unverified citations are not reported as broken). The full suite grows
  1072 → 1094 and repo-wide branch coverage 87.56% → 87.93%
  (lines 98.33%, functions 96.75%); lint, both typecheck configs, the secret
  scan, `verify:arch` and `verify:wiki` stay green.

## [0.355.0] - 2026-12-03

### Changed

- **Transfer-tool branch coverage closure (test-only)**: the three
  lowest-branch-coverage tool entry points — `repowiki-import`
  (69.64% → 93.48%), `repowiki-export` (76.67% → 91.11%) and
  `repowiki-index` (73.91% → 90.91%) — are driven to ≥90% branches with a
  dedicated suite (`test/tool-transfer-branches.test.js`, 14 tests) that
  enumerates the previously unexercised paths instead of touching product
  code: the `output.render` conditional matrices (legacy hand-made
  snapshots without a manifest, verified vs failed verification with the
  check-capped suffix, unlisted files with and without path lists,
  cancelled runs, bounded failed-copy details, incompatible-index
  warnings, index capped/ignored/skipped suffixes and git provenance with
  a branch name and a detached HEAD) plus the defensive `execute` edges
  (an unparseable `_snapshot.json` refused by default and imported under
  `allowCorrupt=true`, a manifest whose `files` field is not an array
  degrading the copy allow-list to "everything", a pre-aborted signal
  producing a partial snapshot/import with the actionable re-run hint,
  missing `ctx.fs` capability, whitespace-`root` fallback to the session
  directory and non-array `exclude`). The full suite grows
  1058 → 1072 and the repo-wide branch coverage 87.35% → 87.56%
  (lines 98.32%, functions 96.67%); lint, both typecheck configs, the
  secret scan, `verify:arch` and `verify:wiki` stay green.

## [0.354.0] - 2026-12-03

### Changed

- **DSH upstream dual-branch governance (BA1–BA10)**: the plugin project now
  runs on a stable (source of truth) / develop (next-minor dev) split with a
  pristine `upstream-mirror` of deepseek-harness, frozen `release/vX.Y`
  snapshot branches, and `scripts/verify-branches.mjs` enforcing the version
  relation, baseline lock, and UB status in CI. `UPSTREAM-BREAKING.md`
  registers UB-001..UB-012 — **all 12 resolved** without a new host build:
  four by source-level token checks (`verify-host-tokens --git-ref`),
  document-level review and the seam-contract audit (UB-010, 104 revised
  files), the other eight by architectural immunity (zero build-time
  dependencies). DSH-BASELINE.md locks `0.2.2-rc.5` (all dsh tags are
  pre-releases; `engines.dsh >=0.2.2-rc.5`). `scripts/upstream-diff.mjs`
  detects nested package/export/signature changes, seam-document diffs, the
  `ctx.*` service graph and `!:` breaking commits between refs. Tests grew
  1043 → 1058 with the governance contract suites.
- **Complexity remediation campaign completed (BA11–BA75)**: every
  high-complexity function is now below the threshold — repo-wide
  **high 135 → 0, complexity burden 736 → 0, max 86 → 14, architecture
  score 45 → 65**. 35 files were cleared (all `src/` production code and all
  `scripts/` tooling) via verified per-batch refactors, each guarded by the
  nine-gate pipeline (full test suite, lint, typecheck on both configs,
  coverage ≥95/85/85, secret scan, architecture baseline, bench budget, wiki
  freshness, npm audit) plus path-specific equivalence nets — corpus
  index/render A/B differentials, fixture-driven execute+render probes and
  immutable `verify-arch` baselines (cycle groups, duplicate blocks and
  unresolved imports held constant throughout). The complexity metric now
  measures itself below its own threshold (a self-verifying engine since
  BA58), and the per-file function caps were recalibrated (400/4000) so gate
  statistics can no longer hide tail highs.
- **Tooling hygiene guards (BA76–BA77)**: `npm run lint` is fully clean
  (0 errors, 0 warnings). A zero-dependency custom ESLint rule
  `local/no-double-jsdoc` now fails the lint gate on leftover JSDoc
  (consecutive JSDoc blocks with no code between them — the recurring
  refactor-residue signature), exempting module banners and standalone
  `@typedef`/`@callback` declarations; 78 stale JSDoc blocks were removed
  (−794 lines) across 35 files with comment-only, test-verified diffs.

## [0.353.0] - 2026-12-01

### Changed

- **repowiki-cards decomposition (pure refactor)**: the cards tool's
  factory `repowikiCardsTool` (37 estimated complexity — the repo maximum)
  is regrouped around module-scope helpers — `resolveCardsArgs` (target /
  limit / offset / depth normalization), `searchCardsMatches` (symbol
  search dispatch), `rankHybridMatches` (BM25 re-rank over
  cards/wiki/accepted-memory documents), `rankKnowledgeDocuments` (docs
  BM25 with the empty-query hint), per-facet collectors
  (`referencesFacet`, `importsFacet`, `dependentsFacet`, `usagesFacet`,
  `callGraphFacet`, `wikiReferencesFacet`) gathered by
  `collectCardsFacets`, `summarizeIncludedMemories`,
  `lazyAcceptedMemories` (memoized accepted memory shared by docs and
  includeMemory), `assembleCardsResult` (output assembly, original key
  order preserved), plus the extracted `renderCardsResult` and
  `summarizeCardsResult`. Equivalence is proven by a 40-scenario tool-level
  A/B across a seeded fixture corpus (cards + wiki manifest + accepted/
  pending memory, covering docs/hybrid/wiki/memory/locale-fallback) and
  the AITester/skillspector corpora (references 81/87 entries, usages,
  callGraph, dependents, hybrid, docs) — execute results, rendered text
  and presentResult summaries are **byte-identical** to HEAD; all 1043
  tests pass. Complexity burden 785 → 756, max 37 → 36, high 134.

## [0.352.0] - 2026-12-01

### Changed

- **repowiki-extract execute decomposition (pure refactor)**: the extract
  tool's `execute` (35 estimated complexity) and its factory
  `repowikiExtractTool` (36) are regrouped around module-scope helpers —
  `runLocaleExtraction` (per-locale orchestration: bounded-concurrency
  worker loop over a shared cursor, failure sorting, knowledge-index
  phase), `processExtractCandidate` (single-candidate pipeline: skip guard
  → source read → dispatch with retry → render → write, returning a
  `{tally, retried, aborted, failed}` outcome), `dispatchCardExtraction`
  (bounded retry with exponential backoff; explicit model skips do not
  retry, cancel stops immediately), `writeExtractedCard` (second-check
  write inside the asset-root critical section), `writeLocaleKnowledgeIndex`
  (module→cards manifest with the lastRun snapshot, original key order
  preserved), plus `readExtractSource`, `extractSkipReason` and
  `extractProjectContext`. Equivalence is proven by a 13-scenario tool-level
  A/B with stub subagents (fresh extraction, unchanged skip, force
  re-extract, manually-edited protection, orphaned cards, non-ASCII
  bad-slug failure, multi-locale, retry-then-success, all-failed, mid-run
  cancel, concurrency 2, no index) — execute results and all written
  artifacts (cards + knowledge manifests, timestamps and temp paths
  normalized) are **byte-identical** to HEAD; all 1043 tests pass.
  Complexity burden 828 → 785, high 138 → 136.

## [0.351.0] - 2026-12-01

### Changed

- **buildExternalImports decomposition (pure refactor)**: the external-import
  provenance builder (36 estimated complexity) is regrouped around
  module-scope helpers — `externalImportEdgeLines` (resolved-edge line
  index), `externalImportSpecifier` (the judgement chain: non-relative,
  JS/TS `node:`-only, no resolved edge, top-level name not a repo module),
  `addExternalImportNames` (named/alias local names) and
  `addExternalBoundModules` (`import x`, `import x as y`, `import * as ns`
  module-object bindings). Equivalence is proven by full index-document
  A/B on AITester (998 files, 20000 calls, unresolved 386) and skillspector
  (181 / 4601 / 182) — **byte-identical** (external-import tables feed the
  unresolved-call diagnostics, so identical unresolved counts cover the
  path); all 1043 tests pass. Complexity burden 850 → 828, high 139 → 138.

## [0.350.0] - 2026-12-01

### Changed

- **extractHaskell decomposition (pure refactor)**: the Haskell symbol
  extractor (40 estimated complexity) is regrouped around module-scope
  helpers — `haskellClassMembers` (class-body method signatures including
  multi-line `name` / `::` pairs), `haskellTypeLevelDecls` (module / data /
  newtype / type-family / class / pattern), `haskellValueLevelDecls`
  (operator signatures/definitions, value signatures, multi-line
  signatures, function definitions with the reserved-word exclusion now a
  `HASKELL_DEF_KEYWORDS` set) and `mergeHaskellDecls` (signature+definition
  merge with union ranges and export-list visibility). The bare-name
  branch keeps its "match consumes the line even without a `::` follow-up"
  semantics by returning an empty array. Equivalence is proven by a
  dedicated Haskell corpus A/B: a synthetic module covering export lists,
  records, newtype, type families, class methods (including multi-line
  signatures), pattern synonyms, operator definitions and private
  underscore names produces a **byte-identical** complete index (16
  symbols with exact kinds / exported flags / ranges), as do AITester and
  skillspector; all 1043 tests pass. Complexity burden 876 → 850, max
  41 → 37, high 140 → 139.

## [0.349.0] - 2026-12-01

### Changed

- **buildReexportMaps decomposition (pure refactor)**: the barrel/reexport
  map builder (40 estimated complexity) is regrouped around module-scope
  helpers — `reexportDefinitions` (default-export names plus the Python
  file set), `addStarTarget` (star re-export target dedup — the previously
  duplicated part/star insertion), `addNamedTarget`, `addReexportAlias`
  (same-target/same-name dedup) and `aliasMapOf` (edge alias parsing), with
  `collectReexportEdges` keeping the part / explicit-reexport / Python
  barrel gate and the star/named/alias registration loop. Equivalence is
  proven by full index-document A/B on AITester (998 files, 20000 calls)
  and skillspector (Python, 181 files, 4601 calls) — **byte-identical** —
  plus the downstream references output (`repowiki-cards references=true`)
  on both corpora byte-identical; all 1043 tests pass. Complexity burden
  899 → 876, max 41 unchanged.

## [0.348.0] - 2026-12-01

### Changed

- **fenceLang lookup table (pure refactor)**: the Markdown fence language
  switch (48 estimated complexity, ~50 cases) is replaced by a
  `FENCE_LANG_ALIASES` map (`shell` → bash, `objc` → objectivec) plus a
  `FENCE_LANG_IDS` set covering every supported language, with the exported
  function reduced to `aliases[lang] ?? (ids.has(lang) ? lang : '')`.
  Equivalence is proven by an exhaustive direct differential: 59 inputs
  (every supported language, unknown strings, empty/whitespace, non-string
  values, wrong casing) produce **byte-identical** mappings between HEAD
  and the refactor; the docs-consistency test (every documented language
  must yield a non-empty fence) passes; all 1043 tests pass. Complexity
  burden 932 → 899, max 48 → 41, high 141 → 140.

## [0.347.0] - 2026-12-01

### Changed

- **usageImporters decomposition (pure refactor)**: the importer lookup
  (35 estimated complexity) is regrouped around module-scope helpers —
  `isUsageImporterEdge` (per-edge filter cascade: named/wildcard hit, Python
  `__all__` narrowing, Dart `hide` exclusion, Rust/Go wildcard visibility),
  `usageEdgeAliases` (local alias extraction; reexport edges' aliases are
  export-name mappings, not importer bindings), `addUsageImporter`
  (per-path line/alias registration) and `summarizeUsageImporters` (sorted
  output). Equivalence is proven by three result-level A/B differentials:
  `repowiki-cards usages=true` plus a deterministic direct target set on
  AITester and skillspector, and the `repowiki-context` symbol-anchor with
  usages combination — all **byte-identical** between HEAD and the refactor;
  all 1043 tests pass. Complexity burden 953 → 932, max 48 and high 141
  unchanged.

## [0.346.0] - 2026-12-01

### Changed

- **WikiPanel decomposition (pure refactor)**: the wiki panel (39 estimated
  complexity) is regrouped around factory-scope units — `wikiSelectedView`
  (selected page: back button + title + rendered markdown),
  `wikiManifestWarnings` (six manifest-level diagnostics: stale cards/memory,
  failed/missing/invalid/duplicate pages), `filterWikiList` /
  `groupWikiList` (query + only-untracked filtering, module grouping),
  `collectWikiCoverageSummary` (citation-coverage reduce),
  `wikiCoverageNoteLines` (range/unchecked and coverage-gap summary
  paragraphs) and `wikiListEntryButton` (title + coverage/range/orphan
  badges + date). Equivalence is proven by the page-level UI A/B
  differential: twelve states (overview, ready, search, stale filter,
  detail open/Escape close, wiki tab/page/back, memory tab/entry,
  overview mode) snapshot the whole rendered tree plus texts —
  **byte-identical** between HEAD and the refactor; the manifest-warning
  paths are covered by the dedicated wiki-tab unit tests (which caught a
  name collision with an existing `wikiDiagnostics` helper during the
  batch, fixed by renaming); all 1043 tests pass. Complexity burden
  978 → 953, high 142 → 141, max 48 unchanged.

## [0.345.0] - 2026-12-01

### Changed

- **repowikiContextTool execute decomposition (pure refactor)**: the context
  tool's execute (44 estimated complexity) is regrouped around eight
  extracted helpers along its evidence pipeline — `collectAnchorUsages`
  (symbol-anchor lexical usage evidence), `rankKnowledgeDocs` (card/wiki/
  accepted-memory ranking), `applyRepoMapFallback` (static PageRank
  fallback only when no anchors were given), `readContextSnippets`
  (per-file source reads with unreadable disclosure),
  `collectContextRelations` (top-5 import/dependency, cycles, fan-in hubs),
  `renderContextRelationLines`, `collectContextWarnings` (anchor/
  locale/fallback/usage-cap disclosures) and `renderContextFileLines`;
  execute keeps setup, parameter clamping, pack assembly and the result
  shape. Equivalence is proven by a result-level A/B differential on
  AITester: five argument combinations (query-only, paths anchor, symbol
  anchor with usages, no-match, empty early-return) produce
  **byte-identical** results between HEAD and the refactor; all 1043
  tests pass. Complexity burden 1036 → 978, high 144 → 142, max 48
  unchanged.

## [0.344.0] - 2026-12-01

### Changed

- **computeSymbolImpact decomposition (pure refactor)**: the symbol-scope
  impact computation (45 estimated complexity) is regrouped along its five
  data-flow stages — `impactDepthLimit` (depth/result clamping),
  `selectedSymbolsByPath` (changed symbols grouped by defining file),
  `collectImportImpact` (by-index build, wildcard vs named import matching
  against selected symbols), `addReexportImpact` (barrel reexport sites
  count as directly impacted), `collectCallImpact` (deduplicated call-site
  evidence with its own cap) and `expandImpactBfs` (breadth-first expansion
  with result truncation and untruncated test entries). The two previously
  duplicated three-line insertions (direct-symbol set and reference-site
  merge) now share `addDirectSymbol` / `addReferenceSite`. Equivalence is
  proven by a result-level A/B differential on AITester: `repowiki-impact`
  file scope (472 impacted) and symbol scope (60 impacted, callBlast) plus
  rendered text are **byte-identical** between HEAD and the refactor; all
  1043 tests pass. Complexity burden 1067 → 1036, high 145 → 144, max 48
  unchanged.

## [0.343.0] - 2026-12-01

### Changed

- **maskSources state machine decomposition (pure refactor)**: the comment
  and string masking state machine (45 estimated complexity, seven modes)
  is regrouped around mode handlers — `MaskState` (mode / block depth /
  triple-quote character carrier), `maskBlockChar` (block comments with the
  Swift-only nesting depth rule), `maskTripleChar` (triple-quoted strings:
  escaped quotes don't close, trailing backslash never joins lines),
  `maskQuotedChar` (single/double/backtick strings with the same escape
  rule) and `maskCodeChar` (dispatch: line/block comment start,
  `#` comment via `isHashCommentStart` with the Python-unconditional /
  leading-whitespace / PHP-`#[` / JS-private-field rules, triple-quote
  priority over single quotes, quote opens). Handlers return
  `{line, skip}` so the character cursor and masked line stay exact.
  Equivalence is proven by full index-document A/B on AITester (20000
  calls, docstring-masked) and skillspector (4601) — **byte-identical** —
  plus a dedicated masking corpus (Swift nested block comments, JS
  templates/private fields, Python docstrings with fake calls, Ruby
  mid-line `#`) where docstring/comment fake calls are correctly excluded
  and real calls kept, byte-identical; all 1043 tests pass. Complexity
  burden 1098 → 1067, high 146 → 145, max 48 unchanged.

## [0.342.0] - 2026-12-01

### Changed

- **extractAda decomposition (pure refactor)**: the Ada symbol extractor
  (46 estimated complexity) is regrouped around module-scope per-construct
  handlers — `adaExported` (private-unit-frame visibility check shared by
  four call sites), `adaMarkPrivate`, `adaCloseUnit` (`end` line: inner
  control structures only adjust record depth, bare `end;` closes the
  nearest anonymous declare block, named `end` closes the unit and
  back-fills endLine) and `adaPushPackage` / `adaPushSubprogram` /
  `adaPushType` / `adaPushObject` (each returning whether the construct
  matched, with the loop's `genericPending` reset preserved). Since neither
  real corpus contains Ada, equivalence is proven by a dedicated Ada corpus
  A/B: a synthetic corpus covering package spec+body, expression functions,
  single-line bodies, anonymous declare blocks, task types, records and
  private parts produces a **byte-identical complete index**; the two main
  corpora (AITester, skillspector) also stay byte-identical; all 1043
  tests pass. Complexity burden 1129 → 1098, max 48 unchanged.

## [0.341.0] - 2026-12-01

### Changed

- **collectSymbolUsages decomposition (pure refactor)**: the lexical usage
  collector (48 estimated complexity) is regrouped around module-scope
  helpers following the data flow — `collectUsageTargets` (match symbol
  harvest with the 5-target cap), `dartLibraryScanState` (Dart same-library
  file/symbol map with its own cap and overflow set),
  `buildUsageScanPlan` (importer lookup, definition-file self-scan with the
  definition range excluded, importer import lines and aliases, Dart
  same-library registration), `scanUsageSites` (ordered file reads with
  unreadable disclosure, per-name sort, shared site budget, truncation
  flags) and `buildUsageEntries` (importer `(path, line)` dedup expansion,
  cap-excluded importer truncation marking, entry assembly). The target key
  format becomes the shared `usageTargetKey` helper. Equivalence is proven
  by a query-level A/B differential on two corpora: a deterministic
  target set driven directly through `collectSymbolUsages`
  (cross-file symbols, line/no-line mix, over the 5-target cap) plus the
  full `repowiki-cards usages=true` tool pipeline — AITester
  (Python, definition/importer scanning with budget truncation) and
  skillspector (Python, 19 sites truncated) produce **byte-identical**
  results; all 1043 tests pass. Complexity burden 1155 → 1129, max 48 and
  high 146 unchanged.

## [0.340.0] - 2026-12-01

### Changed

- **extractImports dispatch table (pure refactor)**: the import-extraction
  language dispatch if-chain (48 estimated complexity, ~45 branches over 45+
  languages) is replaced by an `IMPORT_EXTRACTORS` table following the same
  idiom as `SYMBOL_EXTRACTORS` / `IMPORT_RESOLVERS`: each language maps to an
  extractor, `vue`/`svelte`, `verilog`/`systemverilog` and `c`/`cpp` share
  theirs, unregistered languages return an empty array, and the CRLF
  normalisation shared by every lines-based extractor becomes the
  `importLinesOf` helper. Equivalence is proven by full index-document A/B:
  AITester (998 files, 4283 edges, 20000 calls) and skillspector (181 files,
  639 edges, 4601 calls) produce **byte-identical complete indexes**; all
  1043 tests pass. Complexity burden 1189 → 1155, high 147 → 146, max
  49 → 48.

## [0.339.0] - 2026-12-01

### Changed

- **extractSymbols dispatch table (pure refactor)**: the symbol-extraction
  language dispatch if-chain (49 estimated complexity, ~45 branches over 45+
  languages) is replaced by a `SYMBOL_EXTRACTORS` table (same idiom as
  `IMPORT_RESOLVERS` / `STACK_DETECTORS` / `NESTED_MANIFEST_RULES`): each
  language maps to an extractor, `vue`/`svelte`, `verilog`/`systemverilog`
  and `c`/`cpp` share theirs, and unregistered languages return an empty
  array. Equivalence is proven by full index-document A/B: AITester (998
  files, 21734 symbols, 20000 calls) and skillspector (181 files, 3407
  symbols, 4601 calls) produce **byte-identical complete indexes**; all
  1043 tests pass. Complexity burden 1224 → 1189, high 148 → 147, max
  50 → 49.

### Security

- **cross-spawn 7.0.6 → 7.1.2**: critical advisory GHSA-ghv9-86vm-4v8m
  (command injection on Windows when spawning batch files, affects
  7.0.0–7.0.6), pulled in transitively via eslint. Patched in place
  (still within eslint's declared `^7.0.6` range, lockfile-only change);
  `npm audit --audit-level=high` is clean again.

## [0.338.0] - 2026-12-01

### Changed

- **resolveImportEdge dispatch table (pure refactor)**: the language dispatch
  if-chain (49 estimated complexity, ~40 branches over 30+ languages) is
  replaced by an `IMPORT_RESOLVERS` table (same idiom as `STACK_DETECTORS`
  and `NESTED_MANIFEST_RULES`): each language maps to a resolver, `c`/`cpp`
  and `verilog`/`systemverilog` share theirs, and unregistered languages fall
  through to the JS/TS branch. Languages with kind-based inner branches
  (rust, php, dart, gdscript, verilog) get extracted resolver wrappers
  (`resolveRustImport`, `resolvePhpImport`, `resolveDartImport`,
  `resolveGdscriptImport`, `resolveVerilogImport`, `resolveJsImport`) whose
  bodies are moved verbatim. Equivalence is proven by full index-document
  A/B: AITester (998 files, 4283 edges, 20000 calls) and skillspector
  (181 files, 639 edges, 4601 calls) produce **byte-identical complete
  indexes**; all 1043 tests pass. Complexity burden 1259 → 1224, high
  149 → 148, max 50 unchanged.

## [0.337.0] - 2026-12-01

### Changed

- **buildReferenceIndex decomposition (pure refactor)**: the reverse-reference
  builder (52 estimated complexity) is regrouped around extracted module-scope
  helpers — `lazyStarDefinitions` (memoised export-name table preserving the
  original lazy evaluation), `expandEdgeSymbolNames` (edge symbol-name
  expansion with Python `__all__` narrowing, Dart `hide` exclusion and
  Rust/Go/Dart wildcard public-visibility rules), `addReferenceSite`
  (deduplicating site writer), `collectBarrelEdges` (barrel-grouped edges),
  `resolveBarrelReferences` (barrel reexport attribution: wildcard potential
  references, barrel-local shadowing, ambiguous origins) and
  `sortReferenceIndex` (stable sorted output). The two previously duplicated
  byName/refs insertion blocks now share `addReferenceSite` (DRY).
  Equivalence is proven by a query-level A/B differential on two real
  corpora: `repowiki-cards references=true` on AITester (JavaScript/TypeScript,
  81 reference entries / 230 sites) and skillspector (Python, 87 entries /
  393 sites) produce **byte-identical** results; all 1043 tests pass.
  Complexity burden 1294 → 1259, max 53 → 50.

## [0.336.0] - 2026-12-01

### Changed

- **useRepoWikiDerived decomposition (pure refactor)**: the derived-data hook
  (53 estimated complexity) is regrouped so each `useMemo` keeps only its
  dependency shell while the bodies move to eight extracted factory-scope
  pure functions — `buildCardRows` (row shape with symbol text, cycle badges,
  card join), `staleCardSet` (sourceDigest drift), `filterCardRows` +
  `sortCardRows` (state/language/tag filters, token scoring, score-then-
  title/updated/path ordering), `topTagsFrom`, `groupRowsByModule` (root-
  first module grouping), `languageDistributionFrom` (index stats with file-
  row fallback) and `baselineDriftFor` (SCC cycle signature diff against the
  archived baseline). All `useMemo` dependency arrays are unchanged.
  Equivalence is proven by the page-level UI A/B differential: twelve states
  (overview, ready, search, stale filter, detail open, Escape close, wiki
  tab / page / back, memory tab / entry, overview mode) snapshot the whole
  rendered tree plus texts — **byte-identical** between HEAD and the
  refactor; all 1043 tests pass. Complexity burden 1333 → 1294, max 54 → 53.

## [0.335.0] - 2026-12-01

### Changed

- **RepoWikiPage decomposition (pure refactor)**: the main page component
  (64 estimated complexity, 529 lines) is regrouped around four extracted
  factory-scope units — `useVisibilityReload` (visibilitychange reload with
  the `[load, current, overview]` dep contract), `useRepoWikiKeys` (Escape
  closes detail, `/` focuses search when the cards tab is active; effect
  dep arrays `[detail, memorySelected]` / `[tab]` and the pre-existing
  stale-closure semantics preserved), `RepoWikiHeader` (workspace select
  with empty-list fallback, overview/single mode toggle, reload with its
  guard-wrapped handlers) and `RepoWikiStatus` (idle / no-session / no-asset
  / loading / error branches with the unguarded retry handler; ready and
  unknown statuses render null). Equivalence is proven by a page-level UI
  A/B differential: the page is mounted through the client smoke harness
  with the smoke-test fixture and twelve states are snapshotted (overview,
  select-workspace ready, search, stale filter, detail open, Escape close,
  wiki tab, wiki page open, wiki back, memory tab, memory entry open,
  overview mode) — each snapshot serializes the whole rendered tree (the
  stub's createElement inlines function components, so the tree is the
  resolved DOM) plus all texts, and is **byte-identical** between HEAD and
  the refactor; all 1043 tests pass. Complexity burden 1361 → 1333, max
  64 → 54.

## [0.334.0] - 2026-12-01

### Changed

- **renderMermaidDiagram decomposition (pure refactor)**: the wiki mermaid
  renderer (58 estimated complexity) is regrouped around three extracted
  helpers — `parseMermaidNode` (shape/label extraction with quoted-label and
  paren/threshold handling), `parseMermaidGraph` (line scan: header/direction
  detection, four arrow kinds, subgraph membership, directive lines skipped,
  returns `{nodes, edges, groups, ids, dir}` or null for unsupported diagram
  types) and `layoutMermaidNodes` (iterative longest-path layering with a
  bounded relaxation loop, CJK-aware width estimation, LR column / TD row
  placement returning `{positions, width, height}`). `renderMermaidDiagram`
  keeps only SVG element assembly. Equivalence is proven by a UI-level A/B
  differential: a wiki page with a 7-diagram battery (TD/LR, rounded/rect/
  circle/cylinder/decision shapes, edge labels, subgraphs, quoted labels,
  classDef/style directives, unsupported `sequenceDiagram`, empty graph) is
  mounted through the client smoke harness and all rendered SVG subtrees are
  **byte-identical** between HEAD and the refactor; all 1043 tests pass.
  Complexity burden 1390 → 1361.

## [0.333.0] - 2026-12-01

### Changed

- **extractReceiverOrigins decomposition (pure refactor)**: the receiver-origin
  extractor (55 estimated complexity) is regrouped around extracted helpers —
  `collectScopeBindings` (line-scan binding collection with class-attribute
  ownership), `resolvableRecord` / `pushOriginEntry` (producer判定与去重写入)
  and `emitScopeOrigins` / `emitClosureOrigins` (scoped records with parameter
  shadowing and file-uniqueness guards; closure capture from enclosing
  functions with the unique-scope-name requirement). Equivalence is proven by
  full A/B differential: AITester (18.3 MB index document) and skillspector
  (3.2 MB) produce **byte-identical complete indexes** — receiverOrigins
  affects call attribution, so identical edge/call arrays cover the whole
  path; all 1043 tests pass. Complexity burden 1423 → 1390.

## [0.332.0] - 2026-12-01

### Changed

- **repowikiGenerateTool decomposition (pure refactor)**: the generate tool's
  `runForLocale` closure (execute 63 estimated complexity) is regrouped around
  four extracted helpers — `checkWikiFreshness` (incremental short-circuit:
  cards/memory/graph digests plus citation drift, returning the skip record),
  `synthesizeThemePages` (LLM synthesis with exponential-backoff retry),
  `collectCitationDigests` (bounded pre-read of cited sources outside the
  write lock with miss reasons) and `writeWikiPages` (locked write phase:
  slug dedup, per-page failure isolation, manifest v3 digests, orphans
  reported not deleted, cooperative cancellation). Equivalence is proven by
  full A/B differential: five scenarios (theme first run, short-circuit
  re-run skippedFresh, module granularity, force re-synthesis, no-card
  locale) plus three written artifacts (manifest JSON, overview page,
  deterministic architecture page) are **field-for-field identical** to the
  previous implementation (timestamps and temp dirs normalized); all 1043
  tests pass. Complexity burden 1505 → 1423, max complexity 66 → 64.

## [0.331.0] - 2026-12-01

### Changed

- **verifyLocale decomposition (pure refactor)**: the wiki-gate's per-locale
  verifier (67 estimated complexity) is regrouped around extracted helpers —
  `computeWikiStaleness` (cards/graph/memory digest comparison with the
  generate short-circuit contract), `duplicateManifestEntries`,
  `validateManifestPaths`, `collectLinkDiagnostics` (Markdown-relative link
  resolution, project-root escape, bounded probes) and
  `collectCitationDiagnostics` (citation existence/range/drift/coverage with
  issue/warning recorders injected, preserving the strict-mode severity rules
  and the exact problem-code emission order). Equivalence is proven by full
  A/B differential: a wiki corpus exercising missing pages, duplicate slugs,
  orphans, invalid paths, failed pages and citations is verified under five
  modes (default / strict / require-assets / zh / en) with **byte-identical
  results** (issues, warnings and structured problems all compared); all 1043
  tests pass. Complexity burden 1554 → 1505.

## [0.330.0] - 2026-12-01

### Changed

- **repowikiImpactTool decomposition (pure refactor)**: the impact tool's
  `execute` (47) and `render` (40) are regrouped around extracted helpers —
  `collectSymbolUsages` (lexical usage scan: bounded importer files, unreadable
  files reported, Dart same-library siblings), `collectCallBlast` (distinct
  caller functions vs call sites), `collectImpactNotes` (hint notes in the
  original if order), `renderSymbolScopeLines` and `renderArchitectureLines`
  (text rendering segments). Equivalence is proven by full A/B differential
  on AITester: both file scope (472 impacted / risk 70) and symbol scope
  (60 impacted / callBlast 1 / hint) produce **byte-identical JSON output and
  rendered text** against the previous implementation; all 1043 tests pass.
  Complexity burden 1660 → 1554, max complexity 86 → 67.

## [0.329.0] - 2026-12-01

### Changed

- **repowikiStatusTool decomposition (pure refactor)**: the status tool's
  `execute` (79 estimated complexity) is regrouped around extracted helpers —
  `pushIndexWarnings` (index compatibility/version warnings),
  `countCardStaleness`, `shapeLastExtract` (knowledge snapshot shaping),
  `analyzeWikiIntegrity` (duplicate slugs, orphaned/stale/missing/invalid
  pages, failed pages, graph/memory digest drift, with warnings in the
  original push order), `analyzeWikiCitations` (citation existence/range/
  drift/coverage with its own warning channel, preserving the health-score
  filtering contract), `countMemoryStatus`, `readStatusFacts` (bounded source
  read → duplicates + complexity) and `compareBaselineForStatus`. The
  remaining `execute` is locale/asset setup, small derived reports and the
  output assembly. Equivalence is proven by full A/B differential: on
  AITester (998 files) the complete status output is **field-for-field
  identical** to the previous implementation (only the index `generatedAt`
  timestamp differs, a probe artefact); all 1043 tests pass. Complexity burden
  1768 → 1660, max complexity 87 → 86.

## [0.328.0] - 2026-12-01

### Changed

- **buildIndex decomposition (pure refactor)**: the index orchestrator
  (estimated complexity 97) is regrouped around extracted helpers —
  `NESTED_MANIFEST_RULES` + `selectManifests` (16 nested-manifest caps as a
  table; a file hitting any cap is skipped exactly like the chained
  `if … continue` it replaces), `readManifestTexts` (bounded concurrent
  manifest read, deterministic key order), `tallyIndexResults` (parallel
  result counting), `collectKotlinTypeNames`, `resolveDependencyEdges`
  (second-pass import edges incl. Kotlin type-wildcard narrowing and Go
  internal violations) and `countLanguagesByFile` / `capInternalWarnings`.
  The main flow is now a flat walk → parse → manifests → edges → calls → doc.
  Equivalence is proven by full A/B differential: AITester (998 files /
  21,734 symbols / 4,283 edges / 20,000 calls) and skillspector (181 files /
  3,407 symbols / 639 edges / 4,601 calls) produce **byte-identical index
  documents** (18.3 MB / 3.2 MB JSON with only timestamps stripped), all 1043
  tests pass. buildIndex 97 → ~14, repository complexity burden 1848 → 1768,
  max complexity 97 → 87.

## [0.327.0] - 2026-12-01

### Changed

- **buildCallEdges decomposition (pure refactor)**: the call-graph attribution
  core (estimated complexity 83) is regrouped around five extracted pure
  helpers — `buildCallDefinitions` (callable definitions + known-names),
  `buildInheritanceTables` (lightweight inheritance map, class-name set and
  class-paths), `buildReceiverOriginsTable` (assignment-origin table),
  `isExternalReceiverBinding` (external-import proof) and
  `resolveConstructorTarget` (constructor-call attribution with local/barrel
  narrowing and dedup) — leaving the main loop as a flat per-site resolution.
  Equivalence is proven by full A/B differential against the previous
  implementation: AITester (998 files, 20,000 call edges, 386 unresolved) and
  skillspector (181 files, 4,601 edges, 182 unresolved) produce
  **byte-identical edge lists and unresolved detail arrays**, and all 1043
  tests pass. `buildCallEdges` 83 → 34, repository complexity burden
  1890 → 1848 (the high-function count stays 141 → 142 because one extracted
  helper lands at 16 — exactly the decomposition case the v0.326 burden
  ratchet is designed to accept).

## [0.326.0] - 2026-12-01

### Changed

- **RepoWikiPage decomposition (client.js, pure refactor)**: the page
  component (176 estimated complexity, the repository's largest hotspot) is
  split into three custom hooks and one presentational component:
  `useRepoWikiData` (workspace index/cards/wiki/memory loading with cancellation
  and the shared request sequencer), `useOverviewData` (per-workspace overview
  statistics), `useRepoWikiDerived` (the pure derived-data memo chain) and
  `RepoWikiFacts` (stats bar, index warnings, language distribution, hub/baseline/
  core-file bars). `RepoWikiPage` keeps workspace selection, UI state and the
  page shell; buttons/primary/input styles moved to factory scope. Behaviour is
  unchanged: all 46 client smoke tests pass unmodified, and the rebuilt self-index
  statistics are identical (152 files / 418 edges / 285 unresolved calls).
  Client complexity: RepoWikiPage 176 → 64, repository max complexity 176 → 97.

- **Complexity-burden ratchet (architecture gate metric)**: `highComplexity`
  (count of functions ≥ 15) is a step function that penalises decomposition —
  this very refactor raised the count 139 → 141 while cutting the repository's
  total excess complexity by 63 and the maximum by 79.
  `computeComplexity` now also returns `burden` (Σ max(0, complexity −
  threshold)); the baseline records it as a new ceiling and the gate ratchets
  on it as the hard limit, with `highComplexity` demoted to a creep backstop
  (a count increase only fails when the burden did not improve — verified by
  a dedicated test using the real 139/141 vs 1954/1891 numbers from this
  refactor). Old baselines without the field keep the previous behaviour
  until the next `--update`. `repowiki-status` exposes `complexity.burden`
  in its schema and summary.

## [0.325.0] - 2026-12-01

### Changed

- **Stack detector refactor (pure refactor, zero behaviour change)**:
  `detectStack` had grown into a 29-branch `else if` dispatcher (cyclomatic
  complexity 130, one of the self-index hotspots). It is now driven by a
  `STACK_DETECTORS` table of `{match, run}` pairs over 30 exported
  `detectXxxManifest(info, path, text)` pure functions; `detectStack` itself
  keeps only traversal, first-match `break` (equivalent to the else-if chain)
  and technology dedup. Equivalence was proven differentially: 24 synthetic
  manifests covering every detector plus 4 real corpus manifests
  (AITester/skillspector/self) produce byte-identical output (technologies,
  dependency counts, project name) against the previous implementation, and
  the rebuilt self-index statistics are unchanged (152 files / 418 edges /
  285 unresolved). `src/stack.js` high-complexity functions 1 → 0
  (max now 21); repository-wide 140 → 139 and the architecture baseline was
  re-tightened accordingly. No index content change, no parser bump.

## [0.324.0] - 2026-12-01

### Fixed

- **Symbol block ranges no longer swallow the rest of the file** (a real
  cross-language precision bug): `findBlockEnd` counted braces naively, so
  string literals (`includes('{')`), JSDoc type tags (`@param {string}`),
  regex character classes and escapes (`[^={]`, `\{`), and — the largest
  contributor — single-line JSDocs (`/** … */` on one line, which silently
  armed the multi-line block-comment state and skipped every following line
  until the next `*/`) all inflated `endLine`. Template literals used by
  `new RegExp(`…\{`)` in the Java/C# member matchers did the same. On this
  repository self-index the effect was dramatic: `extractDart` was recorded
  as 88–6796 (the whole file) and `maxComplexity` **1469 → 176**,
  high-complexity functions 163 → 140 — the remaining hotspots (RepoWikiPage,
  detectStack, buildIndex) are genuinely large functions rather than
  measurement artifacts. All 164 inflated symbol ranges collapse to correct
  boundaries.

### Changed

- Parser v58 (schema stays v10): `files[].symbols[].endLine` corrected;
  existing indexes need a rebuild. Corpus call-graph counts are unchanged
  (AITester 386 unresolved / 6,508 ambiguous, skillspector 182 / 556) — the
  fix narrows to range precision, and the complexity signal it feeds.
- `stripCommentsAndStrings`/`findBlockEnd` are exported for direct testing;
  three regression tests cover string/regex braces, single- vs multi-line
  JSDoc, and multi-line template literals.

## [0.323.0] - 2026-12-01

### Changed

- **The one real cross-source duplicate block is gone**: audited the 11
  duplicate blocks reported by the architecture baseline. Nine are benign
  test-file boilerplate (import headers, fixture setup), one is a three-line
  CLI entry idiom, one is a JSON-schema declaration coincidence — and one was
  real: `module-doc.js#moduleHubs` had copied `references.js#topDependents`
  fan-in aggregation (with a module filter). The aggregation is now the shared
  exported `aggregateFanIn(edges, targetFilter?)`, used by both
  `topDependents` and `moduleHubs`; duplicate groups drop 11 → 10 with zero
  behavior change (1037 tests green). Regression test added for the helper's
  dedup/self-reference/bad-edge/filter contract.

## [0.322.0] - 2026-12-01

### Changed

- **The deterministic architecture page is now generated even without
  knowledge cards**: `repowiki-generate` used to return early with
  `No knowledge cards found …` before reaching the page pipeline, so a newly
  indexed repository had an empty wiki — not even the zero-model architecture
  overview, which only depends on index facts (layers, cycles, PageRank,
  baseline). The card gate is now a hint, not a short-circuit: with
  `granularity: 'module'` (or a theme run whose synthesis is empty) the
  architecture page is still written, and the card hint takes precedence over
  the theme-empty hint so users are guided to `repowiki-extract` first. Also
  verified end-to-end: this repository's own assets now include a verifiable
  architecture page (33 citations, all tracked, `verify:wiki` strict PASS).

## [0.321.0] - 2026-12-01

### Added

- **Performance budget gate**: `npm run verify:bench` (`scripts/verify-bench.mjs`)
  runs the synthetic benchmark — the same 1000-file repo as `npm run bench` —
  and fails when cold indexing exceeds 120 ms, warm (incremental) exceeds
  60 ms, or RSS exceeds 140 MiB. Budgets sit at ~2× the measured baseline
  (57/22/86 MiB) so machine variance never trips the gate while a real
  regression always does; the incremental call-graph consistency guard is
  re-checked in the same run. `measureBench`/`budgetBreaches`/`PERF_BUDGET`
  are exported with unit tests (custom budgets, per-item judgement), and the
  gate is wired into CI as the new `performance` job. `scripts/bench.mjs`
  exports `makeSyntheticRepo` and only runs its main when executed directly,
  so the gate reuses the exact fixture.

## [0.320.0] - 2026-12-01

### Added

- **Receiver-qualified constructor attribution** (debt re-evaluated and
  implemented): `ex.ExecutorAgent()` / `live_mc.CandidateResult()` —
  `from src.agents import executor as ex` followed by a receiver-qualified
  construction — had no candidates because classes are excluded from the
  callable definition index, and the bare-constructor block rejected any
  receiver. Corpus re-quantification after v0.313 found **75 unresolved sites
  on AITester** whose receiver resolves through an import binding to exactly
  one repository file. When that holds, the constructor is now attributed to
  the class in that file (same edge shape as the existing
  bare-constructor attribution). All other receivers — local variables,
  external library aliases, multi-file barrels — stay unresolved rather than
  guessing a class target by name.

### Changed

- Parser v57 (schema stays v10): attribution-only; existing indexes need a
  rebuild.

### Measured

- AITester: `callsUnresolved` 403 → 386, ambiguity 6,523 → 6,508 (several
  ambiguous sites resolved to unique edges); skillspector unchanged at 182.
  Three regression tests cover the unique-binding attribution, the
  no-binding conservative path, and the multi-file barrel guard. 1027 tests
  green.

### Debt ledger update

- Module-level alias attribution (`_suite = real_fn` re-exported by name):
  re-quantified at **14 sites across 1 of 954 Python files** — the v0.307
  YAGNI decision holds (schema cost still not justified at this corpus
  scale).

## [0.319.0] - 2026-12-01

### Changed

- **Test-only: client event effects now covered**. The document stub used to
  swallow `addEventListener` (empty function), so three real UI event effects
  had never fired: `/` focus-search shortcut (with input-locator and
  Ctrl-modifier exclusions), `Escape` closing an open card detail, and
  `visibilitychange` reload-on-visible / no-op-when-hidden. The stub now keeps
  a listener registry an tests dispatch events through it; additionally the
  overview mode's per-workspace row error (failed stats read surfaces
  `loadFailed` instead of being swallowed). `client.js` lines 97.43 → 98.02 /
  branches 81.55 → 82.54 / functions 91.17 → 91.76; repository 98.37 / 88.22 /
  95.62, 1024 tests green. No source changes; no parser/schema bump.

## [0.318.0] - 2026-12-01

### Changed

- **Test-only coverage hardening for the web client**: `client.js` had
  81.55% branches / 91.17% functions. Four tests close real gaps: the
  `needWorkspace` prompt when generate actions run without a selected
  workspace (single-library mode switch first, since the page defaults to
  overview mode), the Wiki empty state (`wikiEmpty` copy when no pages exist —
  required a new `dirsOverride` parameter on the fake-remote helper because
  entries are enumerated from the directory, not the manifest), Wiki search
  filtering by title/file, and Markdown thematic-break/blockquote rendering.
  `client.js` 97.43 → 97.80 lines / 81.97% branches / 91.74% functions;
  repository 98.35 / 88.20 / 95.62, 1020 tests green. No source changes; no
  parser/schema bump.

## [0.317.0] - 2026-12-01

### Changed

- **Test-only coverage hardening for the context tool**: `src/tool-context.js`
  had 76.26% branches / 92.31% functions. Three tests close the structural
  gaps: the pure `render` degradation fallback (no-index and empty-text values
  produce the documented `No usable index` copy instead of throwing),
  accepted-memory entries as routing documents (written through the real
  `writeMemory` so the JSON frontmatter contract is exercised end-to-end),
  and the symbol-anchor usage scan with an unreadable importer (the `usage
  unknown for …` relation line). `tool-context.js` now 100% lines /
  96.15% functions; repository 98.30 / 88.14 / 95.50, 1016 tests green.
  No source changes; no parser/schema bump.

## [0.316.0] - 2026-12-01

### Changed

- **Test-only coverage hardening for the cards tool**: `src/tool-cards.js` had
  no dedicated tests — `references`/`imports`/`dependents`/`usages`/
  `callGraph`/`wikiReferences` output parameters were only exercised through
  unrelated corners. A new `test/tool-cards.test.js` drives all six parameters
  through the real tool (index → execute → render): import-level references,
  dependents, lexical usage sites, function-level call graph entry shape, the
  wiki-manifest degradation hint (no manifest → explicit hint), and a
  page-level wiki citation with the render text. `tool-cards.js` lines
  98.30 → 100, branches 86.44 → 87.36, functions 78.57 → 80; repository
  coverage 98.28 / 88.05 / 95.45, 1013 tests green. No source changes; no
  parser/schema bump.

## [0.315.0] - 2026-12-01

### Changed

- **Test-only coverage hardening for the impact tool**: `src/tool-impact.js`
  was at 68.99% branches / 87.10% functions. Four tests close the structural
  gaps: the `presentCall` surface (default `depth: 2` / `includeCallGraph:
  true`, list-shaped `paths`/`symbols` joining), the `readChangedSources`
  unreadable-file catch (index hit but source deleted → hot-spot statistics
  degrade to empty instead of failing), the Dart `part` same-library usage
  scan (`part 'p.dart'` siblings share symbols without import edges, usage
  sites are still discovered), and the cycles render branch (three-file cycle
  shows first three members plus the full sample route). `tool-impact.js` now
  100% lines / 93.55% functions; repository 98.23 / 88.05 / 95.44, 1010 tests
  green. No source changes; no parser/schema bump.

## [0.314.0] - 2026-12-01

### Changed

- **Test-only coverage hardening for hybrid symbol search**:
  `src/hybrid-search.js` had 100% line coverage but only 51.67% branch
  coverage — every defensive path (malformed `documents`/index entries,
  missing `path`/`name`/`kind`/`lang`/`module`, blank document bodies,
  `allowedPaths` filtering, empty tokenization, negative/non-integer `offset`,
  fractional `limit`) and the full lexical-strength ladder (exact 40 >
  prefix 20 > substring 8) plus the export-then-line tie-break had never been
  exercised. Four new tests close the gap: `hybrid-search.js` branches
  51.67% → 80.95%, repository branches 87.91% → 88.03%, 1006 tests green.
  No source changes; no parser/schema bump.

## [0.313.0] - 2026-11-30

### Added

- **`importlib.abc.Loader` protocol methods now classify as external**: the
  dynamic-loading idiom `spec.loader.exec_module(mod)` (38 sites on AITester,
  the largest single remaining name) sat in `unresolved` because `loader` is a
  local variable with no lexical type evidence. `exec_module`, `create_module`
  and `load_module` join `PYTHON_BUILTIN_METHODS`; a repository implementing a
  custom `Loader` (`def exec_module`) still wins via `knownNames` precedence
  and keeps its real edge. Attribution-only, schema unchanged.

### Changed

- Parser v56 (schema stays v10): attribution-only widening; existing indexes
  need a rebuild.

### Measured

- AITester: `callsUnresolved` 441 → 403 (−38, exactly the `exec_module`
  population); skillspector unchanged at 182; ambiguity unchanged; station
  accounting balances.

## [0.312.0] - 2026-11-30

### Added

- **Python standard-library object method families now classify as external**:
  receiver variables held the largest remaining unresolved classes —
  `match.start()` / `match.groups()` / `match.span()` (re.Match),
  `WE_VB.finditer()` / `re.findall()`-shaped compiled-pattern calls,
  `r.getMessage()` (logging LogRecord), `sub.add_parser()` (argparse),
  `thread.is_alive()` (threading) and `freq.most_common()` (Counter) all had
  no repository definition yet sat in `unresolved`. `PYTHON_BUILTIN_METHODS`
  now carries these families. `start` is included (Thread.start and
  Match.start are the only forms on both corpora); `end` and `group` are
  deliberately excluded — `volume.end("source")` (a custom Span object) and
  frequent same-name definitions elsewhere show a real misclassification
  risk. Attribution-only behind `knownNames` precedence as always.

### Changed

- Parser v55 (schema stays v10): attribution-only widening; existing indexes
  need a rebuild.

### Measured

- AITester: `callsUnresolved` 504 → 441 (−63); skillspector 208 → 182 (−26);
  ambiguity unchanged on both; station accounting balances. Regression tests
  cover Thread/Match `start`, argparse/Counter families, and the caplog-shaped
  `getMessage` split.

### Reverted (recorded for posterity)

- An "origin-internal guard" was prototyped alongside this batch: when a
  receiver's origin chain could prove the receiver is a repository object
  (`pattern = build_pattern()`), built-in method tables would not
  externalize its calls. Corpus measurement rejected it — local variable
  names (`path`, `result`, `data`) collide with global `knownNames`
  constantly, so the guard promoted "cannot prove external" into "proven
  internal" and pushed unresolved 504 → 766 / 208 → 477. The conservative
  reading stayed: method tables and origin proofs remain independent
  mechanisms.

## [0.311.0] - 2026-11-30

### Added

- **Python builtin exception family and `datetime.isoformat` now classify as
  external**: bare constructor calls in `raise ImportError(...)`,
  `raise TimeoutError(...)`, `raise ZeroDivisionError(...)` (and the rest of
  the `builtins` exception family: `BaseException`, `Exception`,
  `ModuleNotFoundError`, the `Connection*`/`Unicode*`/`IO`/`Arithmetic`/
  `Lookup` subfamilies, `Warning` family, etc.) sat in `unresolved` because
  nothing in the repository defines them. `PYTHON_STDLIB_TYPES` now carries
  the full family; `created.isoformat()` joins `PYTHON_BUILTIN_METHODS`
  alongside `strftime`/`strptime`. Both are attribution-only changes behind
  the same `knownNames` precedence — a repository-defined `class ImportError`
  still wins and the call builds a real edge to it.

### Changed

- Parser v54 (schema stays v10): attribution-only widening; existing indexes
  need a rebuild.

### Measured

- AITester: `callsUnresolved` 532 → 504 (−28: 18 exception-family +
  10 `isoformat`); skillspector 224 → 208 (−16). Self-index (JS-only)
  unchanged at 285. Station accounting balances on all three corpora.

## [0.310.0] - 2026-11-30

### Added

- **`import * as ns` local names are now recorded**: JS/TS namespace imports
  (`import * as path from 'node:path'`) kept only `imported: ['*']` — the local
  binding `path` was dropped, so receiver-form calls like `nodefs.readFileSync()`
  and `path.join()` could neither prove the module object nor use the chain root,
  leaving them in ambiguous/unresolved or even building **false edges to
  same-named repository definitions**. `imports[]` now carries optional
  `namespace` (local name), and `buildExternalImports` adds it to `boundModules`,
  so `nodefs.readFileSync(...)` / `path.posix.join(...)` classify as external
  (both corpus Python repos unaffected; they don't use the JS import form).

### Changed

- Parser v53 (schema stays v10): module-object attribution changes; existing
  indexes need a rebuild.

### Measured

Self-index (JS): `callsAmbiguous` 1,296 → 1,282 and **edges −22** — those 22
edges went from repository same-name definitions (e.g. a repository `join`) to
external, which is the correct attribution for a `node:path` module call;
`callsExternal` +38, `callsUnresolved` unchanged. Station accounting balances
(17,527 sites = 3,786 edges + 1,282 ambiguous + 285 unresolved + 12,174 external).

## [0.309.0] - 2026-11-30

### Added

- **Multi-segment receivers now resolve through their chain root** (schema v10,
  per `docs/multi-segment-receiver-proposal.md` option B): call-site extraction
  captured only the last qualifier, so `path.posix.dirname(...)`,
  `mock.patch.object(...)`, `sys.stdout.reconfigure(...)` and
  `concurrent.futures.ThreadPoolExecutor(...)` all lacked the evidence that
  lives on the chain root (`path` / `mock` / `sys` / `concurrent.futures`).
  `files[].callSites` keeps `receiver` as the last segment (v9 semantics
  preserved) and adds optional `receiverChain` (`path.posix`, `mock.patch`).
  Attribution degrades to the chain root only when the last segment has no
  evidence: `externalBinding` checks the root's import bindings,
  `receiverOriginFor` looks up the root's origin, and `isExternalCall` consults
  the module/framework tables at the root — **except** `self` / `this` /
  `super` roots, which never classify as external (`self._condition.wait()`
  stays a genuine recall gap).

### Changed

- Schema v9 → v10 (`INDEX_COMPATIBLE_VERSIONS` gains 10; old indexes read
  unchanged, missing `receiverChain` behaves as before) and parser v52 →
  triggers a full re-extraction.

### Measured

| Corpus | `callsUnresolved` | `callsAmbiguous` |
|---|---|---|
| AITester | 557 → 532 | 6,656 → 6,523 |
| skillspector | 227 → 224 | 556 (no change) |
| dsh-repowiki (self, JS) | 322 → 285 | 1,296 (no change) |

An A/B isolation (same parser version, only the extraction regex swapped)
shows the regex change itself contributes +17 call sites with −38 unresolved
→ external (ambiguous unchanged), i.e. no precision regression: all sampled
new sites are real chained calls (`window.__ModuleLoader__.load`,
`idx.files.map`, `a.path.localeCompare` …), and station accounting balances
(sites = edges + ambiguous + unresolved + external).

## [0.308.0] - 2026-11-30

### Added

- **Object-literal methods are now symbols**: `extractJsLike` previously only
  collected methods inside `class` bodies, so every tool-definition pattern —
  `export function repowikiXxxTool(ctx) { return { … async execute(args) {…} } }`
  — lost its primary entry point: the `execute` method was absent from the
  symbol index (a `repowiki-cards` query for `execute` found nothing) and the
  definition line's signature produced **phantom call sites**. Object literals
  opened by `const NAME = {`, `const NAME = (args) => ({` and `return {` now
  contribute methods (shorthand `name(args) {`, arrow `name: (args) =>`,
  `name: function (args) {`), attributed to the outer variable/function name,
  with method bodies skipped so nested local objects don't get mis-attributed.
  Pure data properties (`label: 'x'`, `nested: { … }`) are untouched.

### Changed

- Parser v51 (schema stays v9): symbol tables and call-site attribution change;
  existing indexes need a rebuild.

### Measured

On the self-index (this repository, JS): **`callsUnresolved` 606 → 322** — the
291 `execute` sites leave the unresolved top-N completely: 11 definition-line
phantoms are excluded by `definedHere`, and the ~280 `tool.execute(...)` calls
move from "recall gap" to the more accurate **ambiguous** classification
(`callsAmbiguous` 1,029 → 1,296), because the index can now see the eleven
`execute` definitions but the lexical receiver (`tool`) cannot decide which.
99 object methods gain parent attribution (e.g. `workspaces`, `makeStubCtx`,
`repowikiCardsTool`). AITester and skillspector are unaffected (Python
corpora); the 11 tool entry points are now queryable symbols.

## [0.307.0] - 2026-11-30

### Added

- **JS/TS builtins and `node:` imports split out of `callsUnresolved`**: on
  JavaScript/TypeScript corpora the unresolved list was dominated by built-in
  constructors — `new Set(...)`, `new Map(...)`, `new AbortController(...)`,
  typed arrays and Web/Node globals were missing from the bare-call external
  table (they existed only as *receivers*). `EXTERNAL_GLOBALS` now covers the
  ES collections, async primitives, typed arrays/buffers, Web API
  constructors (`URL`, `Headers`, `Request`, `Response`, `Event`,
  `TextEncoder`, …) and Node's `Buffer`; repository-name precedence still
  wins (a repository class named `Set` is unaffected).
- `buildExternalImports` previously only handled Python ("JS module semantics
  are riskier"); it now also handles JS/TS **but only for `node:` protocol
  specifiers** (`import { spawnSync } from 'node:child_process'`) — a Node
  built-in cannot resolve to a repository file, so the evidence is zero-ambiguity
  while npm bare specifiers (node_modules / path aliases) stay unresolved.

### Known limitation

- JS namespace imports (`import * as path from 'node:path'`) do not record the
  local binding name in the index, so receiver-form calls like
  `path.posix.dirname(...)` are not yet split; a future parser version records
  the namespace alias. Multi-segment receivers (`mock.patch.object`,
  `path.posix.dirname`) still resolve by their last segment only, per the
  lexical-attribution design.

### Changed

- Parser v50 (schema stays v9): attribution-only change, `callSites` payloads
  unchanged; `stats.callsExternal` / `stats.callsUnresolved` shift, so
  existing indexes need a rebuild.

### Measured

| Corpus | `callsUnresolved` | `callsExternal` |
|---|---|---|
| AITester | 557 (no change, Python corpus) | 41,439 |
| skillspector | 231 → 227 | 8,019 → 8,026 |
| dsh-repowiki (self, JS) | 700 → 639 | 12,045 → 12,107 |

The self-index is the direct beneficiary: this repository's own JS unresolved
dropped 1,203 → 639 across v0.306–v0.307 as 564 built-in-constructor and
`node:`-import call sites were correctly classified.

## [0.306.0] - 2026-11-30

### Added

- **pytest MarkGenerator and pydantic model families split out of `callsUnresolved`**:
  `pytest.mark.skipif(...)`/`pytest.mark.xfail(...)`/custom marks had receiver
  `mark` with no repository binding evidence, so they sat in `callsUnresolved`
  even though `mark` is pytest's MarkGenerator and can never resolve to a
  repository definition. `isExternalCall` now classifies a framework property
  generator's member calls as external when the repository has no same-named
  symbol (keeping the "repository names win" precedence — e.g. a repository
  with its own `mark` function keeps the calls as genuine unresolved).
  Likewise `GapFillResult.model_validate(data)` / `model_dump(...)` where the
  receiver is a repository class and the method name belongs to
  `pydantic.BaseModel` now classify as external (the method is inherited from
  the external base); receivers that are not repository symbols stay
  unresolved so real recall gaps are not masked.

### Changed

- Parser v49 (schema stays v9): only the external/unresolved attribution of
  existing call sites changes; `callSites` payloads are unchanged, but
  `stats.callsExternal` / `stats.callsUnresolved` shift, so existing indexes
  need a rebuild.

### Measured

| Corpus | `callsUnresolved` | `callsExternal` |
|---|---|---|
| AITester | 581 → 557 | 41,415 → 41,439 |
| skillspector | 261 → 231 | 7,989 → 8,019 |

`skipif`/`xfail` leave both corpora's unresolved top-N; the 3 remaining
skillspector `model_validate` sites have non-symbol receivers (`self._schema`)
and stay unresolved by design.

## [0.305.0] - 2026-11-30

### Fixed

- **Documentation drift (P0)**: three version/count snapshots had rotted while
  the code moved on. `README.md`/`README.zh-CN.md` claimed "535 cases" while the
  suite had grown past 980 — the directory-tree line now points to `npm test`
  instead of a frozen number. `docs/runbook.md` told readers to rebuild because
  the index "reads v2–v5, writes v6" while the code reads v2–v8 and writes v9 —
  it now defers to `docs/compatibility.md` and `INDEX_COMPATIBLE_VERSIONS`.
  `docs/coverage.md` claimed `INDEX_SCHEMA_VERSION=8` (v2–v7) while the code is
  at v9 — it now cites the constants.
- **Language count**: both READMEs said "45-language indexing" although Astro
  (v0.276) and GDScript (v0.277) had brought `SYMBOL_LANGUAGES` to 47; both now
  say 47.
- **Roadmap asymmetry**: the EN roadmap had `React parity (v0.34.0)` with no ZH
  counterpart, and the ZH roadmap had `主题令牌实证 (v0.21.0)` and
  `宿主漂移自检 (v0.22.0)` with no EN counterpart (this was the entire 282 vs
  284 entry gap); the three implemented features are now recorded on both sides.
- `docs/adr/0007` only tracked the index schema up to v5; a v6–v9 rollup
  supplements it and points to `compatibility.md` as the living table.

### Added

- Three new `docs-consistency` guards so these cannot rot again: the README
  language counts must equal `SYMBOL_LANGUAGES.size`; the README `test/` line
  may not pin a numeric case count (must point to `npm test`); `runbook.md` may
  not pin a schema version (must point to `compatibility.md`). The
  schema-version guard that already bound `compatibility.md` is why that file
  stayed correct while the unguarded ones drifted.

### Changed

- No parser or index change (documentation + guard batch); no rebuild needed.

## [0.304.0] - 2026-11-30

### Fixed

- **Nested heredocs leaked embedded code as Shell call sites**: a command
  substitution that wraps a heredoc (`PRE_OUT="$("${PY}" - args <<'PY' … PY\n)"`)
  has its `<<` after an odd number of quotes. `shellScan` did not recognise the
  heredoc from inside the quote context, so the whole body was treated as a
  multi-line string in which **every quote pair inside the body toggled the
  state** — the code between those quotes (`print(...)`, `subprocess.run(...)`)
  stayed visible and became phantom Shell call sites, inflating
  `callsUnresolved` and adding false edges whenever a name matched a Shell
  symbol. `shellScan` now recognises a line-ending heredoc redirect from inside
  a quote context, suspends and saves the quote state while the body is masked,
  and restores it on the delimiter line so the outer `"..."` closes correctly
  at `)"`. The non-quote path keeps its existing (non line-anchored) detection,
  so `cat <<EOF | grep x` is unaffected.
- Line-number integrity is unchanged (masked output stays length-aligned
  because heredoc bodies already pushed empty rows).

### Changed

- Parser v48 (schema stays v9): `callSites` and Shell symbol ranges are
  re-extracted, so existing indexes need a rebuild.

### Measured

| Corpus | `callsUnresolved` | Shell unresolved | `callsAmbiguous` |
|---|---|---|---|
| AITester | 600 → 581 | 35 → 16 | 6,658 → 6,656 |
| skillspector | 261 (no change) | 1 → 0 | 556 (no change) |

The 19 removed AITester sites are exactly the embedded Python calls inside
nested heredocs (`print(...)` drops out of the top-N unresolved names);
skillspector has no such script, so it is unaffected by construction.

## [0.303.0] - 2026-11-30

### Fixed

- **Trailing `#` comments leaked phantom call sites**: the shared source masker
  only treated `#` as a comment when nothing but whitespace preceded it on the
  line, so a Python trailing remark such as `result = compute(1)  # recompute
  via compute(x) again` scanned the comment body as code. The example was
  recorded as a second call site on the same line, inflating `calls`,
  `callsUnresolved` (when the name has no repository definition) and even
  creating false call edges when the name matched a real symbol.
  `maskSources(text, lang)` now takes a language: Python classifies `#`
  unconditionally (its lexer does), the other `#`-comment languages (PHP, Ruby,
  GDScript, Elixir, R, Julia, Nim, Nix, PowerShell, HCL, Perl, Tcl) require
  preceding whitespace or line start (and PHP excludes `#[` attributes), while
  JS/TS keep the line-start-only rule so private fields `#x` stay intact.
- **Block comments faked nesting and swallowed real code**: the masker counted
  `/* … */` depth for every language, but only Swift specifies nestable block
  comments. In JS/Java/C-family source, an example `/*` inside a comment made
  the masker wait for a second `*/`, so every call site after the comment's real
  end was masked as comment text. Non-Swift languages now close the comment at
  the first `*/`; Swift keeps depth counting per its spec.
- **Escaped quotes closed triple-quoted strings early**: inside a `"""…"""`
  the masker ignored `\` escapes, so `"""doc with \""" more"""` ended the string
  at the escaped quote and masked the following real code (or worse, re-opened
  a phantom triple string). Triple-quoted mode now skips escaped characters
  like the single/double-quote modes do. On the two benchmark corpora these two
  fixes hit zero files (no escaped triple quotes, no `/*` inside comments) —
  they are correctness guards for repositories that do hit the patterns.
- **Inheritance inheritance of the same bug**: `extractClassInheritance` now
  passes `lang` to the masker, so a trailing comment such as `class Real(Base):
  # legacy class Legacy(OldBase):` no longer registers `Legacy(OldBase)` as
  inheritance.

### Changed

- Parser v47 (schema stays v9): `callSites` and `classInheritance` are
  re-extracted, so existing indexes need a rebuild.

### Measured

| Corpus | `callsUnresolved` | `callsAmbiguous` | call sites (`calls`) |
|---|---|---|---|
| AITester | 606 → 600 | 6,655 → 6,658 | 20,000 (cap) |
| skillspector | 276 → 261 | 557 → 556 | 4,607 → 4,604 |

478 (AITester) and 178 (skillspector) Python lines carry a trailing comment
with a call-shaped remark; those phantom sites no longer enter the call graph
(hence the unresolved drop). The small ambiguous/`ext` drift comes from the
call-site set changing under AITester's 20,000 cap and is within noise.

## [0.302.0] - 2026-11-30

### Fixed

- **Docstring examples were indexed as code**: the shared source masker handled
  single-line quotes only, so the body of a Python triple-quoted string was
  scanned as source. Documentation snippets turned into call sites
  (`pool.acquire()`, `print(...)`, macro examples), which inflated
  `callsUnresolved`, injected pseudo-bindings into `files[].receiverOrigins`
  (crowding out the real binding and quietly blocking external proof), recorded
  `class X(Y):` from a docstring as inheritance, and produced **false call
  edges** whenever an example name matched a repository symbol. `maskSources`
  now masks `"""…"""` and `'''…'''` — single-line and multi-line — as one region,
  and code after the closing quotes still parses normally.
- **Escaped newlines shifted line numbers**: inside ordinary strings the masker
  consumed a backslash escape together with the character after it, so a trailing
  `\` (as in `PROMPT = """\`) swallowed the line break. The masked array ended up
  shorter than the source, and every call site after that line was reported one
  (or more) lines early — 981 AITester and 617 skillspector sites sat on a line
  that did not even contain their name, so card deep links and citations pointed
  at the wrong place. Escapes no longer consume a line break; the invariant
  "`site.name` appears on `site.line`" now holds for all 88,228 + 13,432 sites.

### Changed

- Parser v46 (schema stays v9): `callSites`, `classInheritance` and
  `receiverOrigins` are re-extracted, so existing indexes need a rebuild.

### Measured

| Corpus | `callsUnresolved` | `callsAmbiguous` | module-level call sites | call edges |
|---|---|---|---|---|
| AITester | 962 → 606 | 6,686 → 6,655 | 882 → 682 | 20,000 (cap) |
| skillspector | 596 → 276 | 580 → 557 | 391 → 319 | 4,633 → 4,607 (−26, none added) |

Line-number invariant (`site.name` must appear on `site.line`): AITester
981 → 0 violations, skillspector 617 → 0.

## [0.301.0] - 2026-11-30

### Added

- **Multi-binding provenance**: a receiver bound more than once in the same
  scope (`match = _A.finditer(...)` in one branch, `_B.finditer(...)` in another)
  keeps every producer in a new optional `producers` array. External proof now
  requires **each** binding to prove an out-of-index producer on its own, so one
  repository-code branch keeps normal attribution instead of being waved through.
  Bindings with an unprovable right-hand side (`None`, containers, parameters)
  still drop the whole record.
- **Closure capture**: an inner function or nested test helper now sees bindings
  made in its enclosing function (`barrier = threading.Barrier(2)` → the worker
  closure's `barrier.wait()`), carried into the inner scope only for names it
  actually uses as a receiver. A same-name parameter on either side or the inner
  function's own rebinding blocks the carry, and the enclosing scope name has to
  be unique in the file.
- **Walrus assignment** (`(m := re.search(...))`) counts as a binding in the
  function scope. Conditional right-hand sides (`a if c else b`, `or`/`and`)
  are rejected outright: the runtime value may come from different producers.

### Fixed

- **Python multi-line signatures truncated the symbol block**: `def f(
 ...

  ) -> T:` ended the symbol at the closing `)` line, so every body call was
  attributed to module level and receiver evidence could only be reused when the
  name was bound once in the whole file. The definition header is now measured by
  bracket balance (arguments, return annotation, multi-line base lists) before
  the indentation block is computed; classes with multi-line bases get the same
  fix. Body calls stay with their function and their provenance stays visible.

### Changed

- Index schema 8 → 9 (`receiverOrigins` entries may carry `producers`), parser
  44 → 45 (one-time rebuild).
- `npm run bench` gains a `closure capture` scenario: 200 calls on a receiver
  bound twice in the outer function resolve to 0 unresolved / 206 external with
  evidence, versus 201 falsely claimed repository edges without it.

Measured on the Python corpora: AITester unresolved 988 → 962, ambiguous
6,782 → 6,686, external 40,778 → 40,955; skillspector 678 → 596, ambiguous
581 → 580, external 7,700 → 7,784, calls 4,634 → 4,633 (60 sites from
multi-binding/closure, 22 more once the truncated function ranges were fixed).
Every newly external site is a regex match object (`m.group`/`match.start` from
`re.finditer`) or a `threading.Barrier`/`Event` closure; no edge was removed.
Six sites move the other way — into unresolved — and that is the point: the
truncated ranges used to expose a module-level binding (`subprocess.Popen` for
the `proc` parameter, `logging.getLogger` for `logger`) to unrelated functions,
handing them a false external pass. This repository (JS/TS) keeps the same
call-graph ratios.

## [0.300.0] - 2026-11-30

### Added

- **Receiver provenance** (`files[].receiverOrigins`): the index now records how
  a receiver used in a call was bound — assignment (`TOKEN = re.compile(...)`),
  loop variable (`for match in pattern.finditer(...)`),
  context manager (`with open(...) as f`), and `self.x` / `this.x` attributes.
  Records are scoped to the enclosing function/method; class-body and module
  bindings are reused by inner scopes only when the name is bound exactly once
  in the file, and a same-name parameter suppresses the claim. Extraction keeps
  only single-expression call producers for names actually used as receivers.
- **External proof over provenance**: `buildCallEdges` classifies
  `TOKEN.findall(...)`, `loader.exec_module(...)`, `z3.Solver()`-style calls as
  external when the binding proves an out-of-index producer. Dynamic producers
  (`require`, `importlib`, `functools`, `copy`, `pickle`) never count because
  they can wrap repository code; any repository symbol with the same root name
  always wins; the chain may follow one local hop
  (`pattern = re.compile(...)` → `pattern.finditer(...)`, depth ≤ 3). Proven
  receivers also stop same-named repository free functions from being
  falsely claimed.
- **Plain-import module objects**: `import x` / `import x as y` bind a module
  object whose member calls are external; `from x import y` deliberately does
  not bind `x`. Python `import … as …` aliases are now recorded so the proof
  works for `import time as _time`.
- **Stdlib method coverage**: string/pathlib/datetime/logging/functools names
  (`rsplit`, `isupper`, `expanduser`, `is_absolute`, `strftime`, `setLevel`,
  `cache_clear`, …) join the no-definition external bucket.

### Changed

- Index parser version 43 → 44 (one-time rebuild; index schema stays v8).

Measured on the two Python corpora: AITester unresolved 1,464 → 988,
ambiguous 8,628 → 6,782, external 37,601 → 40,778; skillspector 980 → 678,
632 → 581, 7,308 → 7,700. Besides honest reclassification, the proof removes
false edges: in skillspector 23 edges that previously pointed at same-named
repository functions (`add`, `json`, `stream`, …) are gone and none were added;
in AITester 232 such edges are removed (the 20,000-edge cap then admits later
sites into the freed budget). Closing-import `import x` module receivers
(`openai`, `z3`, `subprocess`) are no longer unresolved.

## [0.299.0] - 2026-11-30

### Added

- **Unresolved-call diagnostics** (`npm run diagnose:calls -- <dir ...>`, dev-only):
  `buildCallEdges` accepts an optional diagnostics collector that records each
  unresolved call site with `{path, line, name, receiver, lang}`; the script
  aggregates by name, receiver, language and file so the next systematic gap
  is chosen from data rather than guesswork. Index building never passes the
  collector, so the runtime path keeps zero overhead and the array stays out
  of the index.
- **Python builtin-method coverage extended**: dict views and set operations
  (`items`, `keys`, `values`, `get`, `update`, `add`, `discard`, …), the full
  unittest/mock assertion family (`assertIsNone`, `assertRaisesRegex`,
  `assert_called_once_with`, …) and logging levels (`debug`/`info`/`warning`/
  `error`/`critical`/`exception`) now classify as external **only when no
  repository symbol shares the name** — a local definition still wins.
- **Known module receivers extended**: `importlib`, `click`, `typer`, `yaml`,
  `httpx`, `tomllib` and `mock` join the module-object list, so
  `click.option(...)`, `importlib.import_module(...)` and `yaml.safe_load(...)`
  stop counting as recall gaps.

### Changed

- Index parser version 42 → 43 (one-time rebuild; schema and call-graph
  semantics unchanged).

Measured on the two Python-heavy corpora, calls and ambiguous counts are
unchanged while unresolved moves 1:1 into external (the honest bucket):
AITester 2,658 → 1,464 unresolved / 36,407 → 37,601 external; skillspector
1,500 → 980 / 6,788 → 7,308. The remaining top names in AITester are
`_TOKEN_RE.findall(...)`-style regex variables and third-party objects such as
`loader.exec_module(...)`, i.e. receiver provenance from assignments — the
next structural gap, deliberately not attempted here.

## [0.298.0] - 2026-11-30

### Added

- **Call blast radius**: symbol-scope impact (with the call graph on) now
  reports `callBlast { callers, sites, samples, truncated }` — how many
  **distinct caller functions** invoke the changed symbols, as opposed to how
  many call sites exist. Module-level call sites count toward `sites` but not
  `callers`; one function calling the same symbol twice counts once. Samples
  are bounded to five `path#symbol` entries, and hitting the per-symbol caller
  cap sets `truncated` instead of silently under-reporting. The rendered line
  reads `call blast radius: N caller function(s) across M call site(s) — e.g.
  a#f, b#g`, and a shared contract (≥ `callBlastThreshold`) is called out.
- **Test confinement**: `confinement { state, testFiles, total }` classifies
  where the impact lands, using path heuristics over the **impacted
  dependents only** (the changed files themselves are excluded, because "this
  change only reaches tests" is the conclusion worth seeing). States are
  `none` (no dependents), `tests` (every dependent is a test file),
  `production` (none is) and `mixed`; the text output adds
  `impact confined to test file(s): N of M affected path(s) are tests`.

### Changed

- **Risk scoring**: the shared-contract width is now a scoring factor —
  `callBlast` at or above `CALL_BLAST_THRESHOLD` (5) adds one point per caller
  function, capped at 20, with the factor text
  `N caller function(s) depend on changed symbol(s) (+P)`. An impact confined
  to tests subtracts 10 points (`impact confined to test file(s) (-10)`);
  scores still clamp to 0–100 and empty impact is never discounted.

Measured on this repository's own index: `readIndex` has 9 caller functions
across 17 call sites, while `assessRisk` has 1 caller across 6 call sites —
the case that motivated separating callers from sites.

## [0.297.0] - 2026-11-30

### Added

- **Import provenance**: a non-relative import is now classified as outside
  the index only when the index itself proves it — the import produced no
  dependency edge (the resolver found no indexed file for it) and its
  specifier's top-level module is not a package in this repository (including
  `src/`-layout second segments). Names bound by such imports (`patch` from
  `unittest.mock`, `re` as a module object) count as external calls and are
  **excluded from attribution**, so a call to an externally imported `patch`
  is no longer claimed by an unrelated same-named function elsewhere in the
  repository. Relative imports and imports that resolve into the repository
  never get this treatment; the whitelist stays as a fallback for cases with
  no explicit import evidence.
- **Dotted and multi-base Python inheritance**: `class TestX(unittest.TestCase)`
  now records `{name:'TestX', base:'TestCase', module:'unittest'}`; multiple
  bases are recorded individually, generic bases (`Base[int]`) normalize to
  `Base`, and `metaclass=`/`*args`/`**kwargs` are skipped. Dotted bases are
  deliberately kept out of the local inheritance narrowing, since a local
  same-named class cannot be verified from a module prefix.

### Deliberately not done

- No blanket "class inherits an external base, therefore every unknown `self`
  method is external" rule: instance attributes holding callables
  (`self.callback(...)`) would be misclassified, and the cost outweighs the
  gain.

### Measured effect

- skillspector (no truncation, clean 1:1): `callsUnresolved` 1,785 → 1,500,
  `callsExternal` 6,503 → 6,788, while `calls` (4,673) and `callsAmbiguous`
  (632) are unchanged — provenance reclassifies without adding edges or losing
  attribution.
- AITester (bounded by the 20,000-edge cap): unresolved 3,051 → 2,658,
  ambiguous 8,662 → 8,628 (34 false-ambiguity cases where a same-named local
  definition used to claim the call), external 35,884 → 36,407. The extra
  external entries come from the cap moving later once fewer edges are built;
  `callsTruncated` stays true.
- This repository (no Python files) is unchanged: re-running the HEAD detector
  against the current tree gives identical counts (1,060 unresolved / 10,428
  external / 3,823 calls / 858 ambiguous).

### Tests

- 942 cases pass (LANG=en and zh): 9 provenance cases (repository-package
  guard, relative imports never external, Python-only scope, external base
  chain, bare call and module-receiver classification, repository imports
  unaffected, dotted-base narrowing exclusion) and 1 inheritance-extraction
  case for dotted/multi bases.

## [0.296.0] - 2026-11-30

### Added

- **Call structure in the deterministic architecture page**: the Repo Wiki
  architecture overview gains a `Call structure` section (after key entry
  points) computed on demand from the index's existing `calls` array —
  no re-index, no schema or parser change. It opens with one summary line
  (hubs with 2+ caller functions, call cycles, recursive functions, module-
  level call sites, `N+` when the hub list is truncated while counts stay
  exact), then lists hubs as `symbol in path#Lx-Ly — N caller function(s), M
  call site(s)` and cycles as `N function(s): a → b → a`. Citation ranges come
  from indexed symbol rows and are clamped to the recorded file length, so
  `verify:wiki` validates the new citations like any other. When the shortest
  route around a cycle exceeds the 8-step cap, the route is omitted and only
  members are listed, never a chain nobody can read.
- **Old indexes stay honest**: an index without a `calls` array produces no
  `Call structure` section at all, matching the `available: false` semantics
  of `repowiki-status` rather than pretending "0 cycles".

### Deliberately not done

- Call structure is **not** folded into the architecture baseline snapshot.
  A cycle or a hub is a structural fact, not a regression verdict; adding it
  would report every existing repository as newly regressed overnight. The
  baseline keeps gating the existing kinds (layer violations, import cycles,
  duplicates, complexity, unresolved imports).

### Measured effect (this repository's page)

- `set` (the Map/Set wrapper in `src/indexer.js`) leads with 73 caller
  functions and 138 call sites, followed by `resolve` (50), `find` (16,
  141 sites), `push` (15) and `makeFakeFs` (15). 0 call cycles, 14 recursive
  functions, 2,321 module-level call sites.
- `makeFakeFs` appearing among the hubs is the point: test fixtures are
  shared hot spots too — editing `test/fake-fs.mjs` ripples through many suites
  — which was previously visible only inside the call graph.

### Tests

- 932 cases pass (LANG=en and zh): 4 new architecture-page cases cover the
  English and Chinese sections, symbol-derived citation ranges with deduplication, section omission for indexes without `calls`, and route omission
  for an oversized cycle.
- Wiki assets were refreshed through the generator's own functions, and
  `verify:wiki` reports 45 tracked citations with 0 drift.

## [0.295.0] - 2026-11-30

### Added

- **Call-graph insights**: new `src/call-insights.js` turns the existing symbol
  call graph into structural findings — shared hubs, mutually recursive
  functions and self-recursive functions — without re-indexing, changing the
  index schema or bumping the parser. Strongly connected components come from
  an iterative Tarjan (explicit stack, no recursion limit); components of size
  ≥2 are reported as call cycles, each with one deterministic representative
  route (BFS from the lexicographically smallest member, depth cap 8, omitted
  when even the shortest route is longer, so a 12-member cycle reports members
  instead of an unreadable chain), never an attempt to enumerate every cycle.
  Self-calls are reported separately as `recursive`, so a single function
  calling itself is never called a "cycle".
  Hubs need ≥2 distinct caller functions (one caller is an ordinary call); ties
  sort by symbol key. Member/group lists are capped and explicitly marked
  truncated while the counts stay exact. Module-level call sites (`fromSymbol`
  empty) count toward `moduleCallSites` but are never cycle members — a module
  is not a callable symbol.
- **`repowiki-status` exposes the insights**: `index.callInsights` (with
  `available: false` for indexes that predate `calls`, rather than a fake
  "no cycles" answer) plus a `Call insights: N hub(s) — e.g. shared ← N
  caller(s); N call cycle(s) — e.g. ping → pong → ping; N recursive` line.
- **`repowiki-impact` discloses call cycles**: when a changed symbol belongs to
  a function-level cycle, the report lists the cycle (members, representative
  route) up to three groups and adds a risk factor
  `N function-level call cycle(s) contain changed symbol(s)` (10 points per
  group, capped at 20), because one edit propagates around the cycle.

### Fixed

- **Alias imports no longer bind the original name**: extraction records an
  aliased import as `imported: ['shared'] + aliases: [{from:'shared',
  to:'bar'}]` (identically in JS and Python), so `shared` is not in scope in
  the importing file. `buildImportBindings` nevertheless registered both
  `shared` and `bar`, which could attribute a call to a name the file never
  imported, and — when the same file also aliased imports from another module —
  fabricated a second target for one local name, turning a uniquely
  attributable call into an `ambiguous` one. Only the alias is bound now;
  un-renamed imports in the same statement still bind their original name.

### Measured effect

- Insight cost on real repositories (7-run minimum, `analyzeCallGraph` alone):
  AITester 20,000 edges 20.2 ms, skillspector 4,673 edges 3.1 ms.
- AITester: 8 call cycles (largest 12 members), 83 recursive functions, 3,147
  module-level call sites, top hub `group` with 141 callers. skillspector: 4
  cycles (largest 5), 18 recursive, 1,121 module-level, top hub
  `run_static_patterns` with 93 callers. This repository: 0 cycles, 13
  recursive.
- The alias fix leaves real-repo call/ambiguity counts unchanged (skillspector
  `calls` 4,673, `ambiguous` 632) — the defect was latent, firing only when the
  importing file aliased the symbol from a single source and no local
  definition of the original name existed. It is fixed at the source rather
  than patched downstream.

### Tests

- 928 cases pass (LANG=en and zh): 12 new insight cases (hubs ordering and
  threshold, cycle detection and truncation, representative route determinism,
  recursion vs cycle, module-level exclusion, bounded options), 2 status cases
  (insights exposed / unavailable on old indexes), 1 impact case (cycle
  disclosure and risk factor), 3 callgraph cases (alias-only binding, mixed
  batch, false-ambiguity regression); 2 existing assertions updated to the
  corrected alias semantics.

## [0.294.0] - 2026-11-30

### Added

- **Constructor call attribution**: a bare `Foo()` (including JS `new Foo()`,
  whose extracted call name is also `Foo`) with no function/method candidate
  now resolves to the repository's class symbol when the class definition is
  unique, or becomes unique after local-first and import-binding narrowing
  (named imports, `Foo as Bar` aliases and single-origin barrels included).
  The edge target is the class itself (`toSymbol` is the class name), so
  symbol-level impact reports instantiation sites as direct evidence when a
  class changes. Multiple class candidates that cannot be narrowed are
  counted as `callsAmbiguous`, never guessed. Qualified `obj.Foo()` calls
  and existing function/method resolution are unchanged. Parser v41
  recomputes derived call edges.
- **Class cards expand construction edges**: `collectCallGraph` now expands
  class symbols in addition to functions/methods; a class entry's `calledBy`
  lists its instantiation sites.

### Measured effect

- skillspector (no truncation): `callsUnresolved` 2,779 → 1,785 and `calls`
  3,679 → 4,673 — a clean 1:1 conversion of 994 constructor sites into edges.
- AITester (full-repo diagnostic, ignoring the 20,000-edge cap): unresolved
  6,097 → 4,029 (2,060 constructor edges, 8 reclassified as ambiguous).
  Reported stats move 4,783 → 3,051; the extra drop includes the truncation
  point shifting earlier because constructor edges consume the cap sooner.

### Tests

- 911 cases pass (LANG=en and zh); 8 new cases cover unique-class attribution,
  import/alias/barrel narrowing, ambiguity without evidence, function
  priority, qualified-call exclusion, class expansion and a Python/JS
  end-to-end index. Two existing expectations updated for the new semantics.

## [0.293.0] - 2026-11-29

### Fixed

- **Shell heredoc call sites**: call-site extraction now reuses the Shell
  scanner's heredoc/quote/comment masking, so embedded Python or JSON inside
  `<<'EOF'` blocks no longer produces fake Shell call sites. Real Shell calls
  outside heredocs are unchanged, and non-Shell languages are unaffected.
  Parser v40 re-extracts cached call sites.
- **Measured effect**: AITester `callsUnresolved` 7,050 → 4,783 (the ~2,300
  shell-embedded "calls" were never Shell calls); skillspector is unchanged.
  Benchmark report regenerated with the new milestone.

### Tests

- 903 cases pass (LANG=en); one new case covers heredoc masking and the
  non-Shell regression.

## [0.292.0] - 2026-11-29

### Added

- **Reproducible call-graph benchmark report**: `npm run bench:report -- <dirs>`
  runs the existing synthetic and real-repo benchmarks and writes
  `docs/benchmarks-callgraph.md` with the v0.285–v0.291 milestone trend plus
  the current run's tables. No timestamps; timings are explicitly marked as
  machine-dependent. Dev-only, no runtime/schema/parser change.
- **Report unit tests**: block extraction and report structure are covered by
  two new cases.

## [0.291.0] - 2026-11-29

### Fixed

- **External-call guard now covers all symbol kinds**: a locally declared
  `class Path` (or interface/type/enum) no longer causes `Path()` to be
  misclassified as an external API. The guard checks every indexed symbol
  name, not only functions and methods.

### Added

- **Python standard-library types** (`Path`, `RuntimeError`, `Counter`,
  `SystemExit`, `ValueError`, `SimpleNamespace`, …) are classified as
  `callsExternal` only after that guard passes. Parser v39 recomputes derived
  statistics.
- **Measured gain**: `callsUnresolved` drops 8,460 → 7,050 (AITester) and
  3,034 → 2,779 (skillspector).

### Tests

- 900 cases pass (LANG=en); 3 new cases cover stdlib types, the local-class
  guard and JS non-regression. The synthetic benchmark mixes builtins,
  receivers, methods and types (200/200 external, 0 unresolved).

## [0.290.0] - 2026-11-29

### Added

- **Python built-in method split**: `callsExternal` now also recognises Python
  container/string/pathlib methods and common framework APIs (`append`,
  `strip`, `write_text`, `add_argument`, `parametrize`, `MagicMock`, …). The
  "no local definition with that name" guard is unchanged, so a repository
  that defines `append` keeps attributing calls to it; other languages are
  unaffected. `isExternalCall` is exported for analysis/benchmark reuse.
  Parser v38 re-computes derived call statistics.
- **Measured gain**: `callsUnresolved` drops 18,071 → 8,460 (AITester) and
  4,824 → 3,034 (skillspector); `callsExternal` rises 26,320 → 35,931 and
  4,458 → 6,248. This JavaScript repository is unchanged.

### Tests

- 897 cases pass (LANG=en); 3 new cases cover method classification, the
  local-definition guard and JS non-regression. The synthetic benchmark now
  mixes builtins, module receivers and methods (200/200 external, 0 unresolved).

## [0.289.0] - 2026-11-29

### Added

- **Call coverage in status and panel**: `repowiki-status` now returns
  `index.callGraph` (`available`/`calls`/`external`/`ambiguous`/`unresolved`/
  `truncated`) and renders a `Call graph:` line; the Repo Wiki overview shows
  the same bounded counts with a tooltip explaining that external calls are
  correctly no-edge, ambiguous calls are never guessed, and unresolved calls
  are genuine gaps. Indexes without call stats are explicitly marked
  unavailable instead of looking complete. No index schema or parser change.

### Tests

- 894 cases pass (LANG=en); new assertions cover the JSON contract, text
  rendering and both panel states (stats present / unavailable).

## [0.288.0] - 2026-11-29

### Added

- **Barrel-aware import bindings**: when an explicit named import points at a
  re-export barrel, `buildImportBindings` now uses the existing
  `resolveReexportOrigins` chain and extends the binding to the unique origin
  file and original symbol name — including through local aliases. Multiple
  origins or unresolvable chains keep the plain edge target, so ambiguity is
  never guessed away. Parser v37 re-computes derived call edges.
- **Measured effect**: real-repo gains are small but honest: AITester
  `callsAmbiguous` 10,003 → 9,996 and `callsUnresolved` 18,073 → 18,071;
  skillspector is unchanged. A controlled 200-call barrel scenario attributes
  200/200 through the re-export and 0/200 without import evidence. Changes to
  this repository's own source during the phase shift its self-index counts,
  so those numbers are not used as a before/after comparison.

### Tests

- 893 cases pass (LANG=en); 3 new cases cover unique barrel origin, aliased
  calls through a barrel and multi-origin ambiguity refusal.

## [0.287.0] - 2026-11-29

### Added

- **Language-aware external-call split for Python**: `callsExternal` now
  recognises Python builtins (`len`, `isinstance`, `print`, `str`, …) and
  standard-library/pytest-fixture receivers (`json`, `ast`, `monkeypatch`,
  `capsys`, …). The existing "no local definition with that name" guard still
  applies: locally defined names are never relabelled, and no edge is ever
  invented. `extractCallSites` additionally skips Python keyword pseudo-calls
  (`in`, `is`, `not`, `assert`, …) while leaving same-named JS functions alone.
  Parser v36 re-extracts and reclassifies cached call sites.
- **Measured gain**: on real repositories `callsUnresolved` drops 40,550 →
  18,073 (AITester) and 8,279 → 4,824 (skillspector); `callsExternal` rises
  5,191 → 26,321 and 1,143 → 4,458. This repo (JavaScript) is unchanged apart
  from a four-site drift caused by the full re-extraction.

### Tests

- 890 cases pass (LANG=en); 5 new cases cover keyword filtering, builtin/module
  external classification, the local-definition guard and JS non-regression.
  `npm run bench -- 1000` asserts 200/200 Python builtin/module calls are
  classified as external with zero unresolved.

## [0.286.0] - 2026-11-29

### Added

- **Import-binding-aware call attribution**: `buildCallEdges` now consumes
  `index.edges` explicit named imports and local aliases (`import { foo as bar }`,
  `use Foo as Bar`, `from x import y as z`, …). Bare calls can resolve through
  the alias to the original symbol name and are narrowed to the imported
  target file; qualified/receiver-type calls narrow to the class definition
  file when that class is actually declared there. Re-export aliases, wildcard
  imports and `this`/`super`/`self` chains are deliberately excluded — only
  explicit local bindings narrow existing candidates, never widen recall.
  Parser v35 re-computes derived call edges from cached call sites.
- **Real-repo attribution comparison**: `node scripts/bench-real.mjs <dirs>` now
  reports calls/ambiguous/unresolved with and without import bindings, using a
  separate inheritance comparison so gains are not double-counted.

### Tests

- 885 cases pass (LANG=en); 5 new cases cover binding extraction, alias and
  receiver-type attribution, local-definition precedence and re-export
  exclusion. Real repositories: `callsAmbiguous` 10,140 → 9,980 (AITester),
  668 → 632 (skillspector), 867 → 795 (this repo); `callsUnresolved` 40,964 →
  40,550 on AITester. `npm run bench -- 1000` asserts 200/200 aliased calls
  attributed with bindings vs 0/200 without.

## [0.285.0] - 2026-11-28

### Added

- **`:` inheritance syntax for C#/Kotlin/Swift**: conservative per-language
  extraction — C# takes the first base unless it matches the `I`+uppercase
  interface convention, Kotlin requires constructor parentheses (interfaces
  have none), Swift takes the first base for `class`/`actor` only and skips
  common protocol suffixes. The inheritance graph accepts only bases with a
  local `class` definition; external interfaces never become ancestors.
  Python/Ruby `self` is treated like `this` for chain resolution. Parser v34.
- **Real multi-language repo benchmark**: `node scripts/bench-real.mjs <dirs>`
  indexes actual repositories (no synthetic code), reports language mix and
  call coverage, and compares calls/unresolved with inheritance cleared.

### Tests

- 880 cases pass (LANG=en); 3 new cases cover C#/Kotlin/Swift extraction with
  interface/protocol rejection, the local-class requirement and `self` chain
  resolution. Real-repo run: AITester 998 files / 21,734 symbols; inheritance
  reduced `callsUnresolved` 40,966 → 40,964 (the project's Python classes rarely
  need cross-class method resolution) — reported honestly, not overstated.

## [0.284.0] - 2026-11-28

### Added

- **Lightweight inheritance-chain resolution**: indexing now records
  `files[].classInheritance` from high-confidence `extends` / Python base-class
  declarations (comments and strings excluded). `this.method()` and
  `super.method()` resolve along the class chain when the defining class has no
  local match — nearest class wins, `super` starts from the parent, ambiguous
  inheritance graphs are never guessed. Parser v33 re-extracts cached sites.
- **Measured gain**: `npm run bench -- 1000` now includes a controlled
  inheritance scenario: 200 subclasses calling an inherited method with two
  same-named candidate definitions yield **200 attributed calls** with the
  chain vs **200 ambiguous** without it.

### Tests

- 877 cases pass (LANG=en); 4 new cases cover inheritance extraction,
  `this` chain resolution, `super` parent-first behavior and ambiguity refusal.

## [0.283.0] - 2026-11-28

### Added

- **Zero-dependency hybrid retrieval**: `repowiki-cards hybrid=true` re-ranks
  symbol matches with BM25 over name/kind/parent, file path/module and the
  file's card/wiki/memory body (CJK bigram aware, reusing `src/search.js`),
  fused with the existing exact > prefix > substring strength. Only matches
  already found by `searchIndex` are re-ranked — natural-language bodies never
  widen recall with name-unrelated symbols. Pagination, totals and truncation
  semantics are unchanged; the render discloses `hybrid BM25` ranking.
- **Real-repo search benchmark**: `npm run bench:search` runs seven queries
  against this repository's actual index (138 files / 1,089 symbols) and 15
  knowledge documents, asserting recall parity and reporting latency plus
  rank changes (e.g. `wiki` now ranks `src/wiki-graph.js` first instead of
  `client.js`).

### Tests

- 873 cases pass (LANG=en); 6 new cases cover document construction, recall
  boundary, BM25-driven re-ranking, pagination/degradation and the tool's
  `hybrid` flag.

## [0.282.0] - 2026-11-28

### Added

- **Honest call coverage split**: `callsExternal` now separates known external
  API calls (`Math.max`, `path.join`, `arr.map`, global constructors, …) from
  `callsUnresolved`, so the latter means a genuine recall gap rather than
  "every external method the project never defines". External classification
  only applies when the repository has **no** definition of that name, so
  locally defined `get`/`has`/`push` are never mislabelled. Schema v8.
- **Scale benchmark with call graph**: `npm run bench -- 3000` now reports
  calls/external/unresolved/ambiguous plus cold and warm (incremental) index
  times, and asserts the incremental call graph matches the cold one.

### Tests

- 867 cases pass (LANG=en); 2 new cases cover external-vs-unresolved
  accounting and the "local definition wins" guard. Benchmark: 3,000 files /
  18,000 symbols / 6,000 calls with 0 unresolved, cold ~114 ms, warm ~55 ms,
  RSS ~109 MiB (two reproducible runs).

## [0.281.0] - 2026-11-28

### Added

- **Panel call-graph view**: file details now show `Called by` / `Calls`
  (function-level) sections sourced from the independent `calls` array.
  Each entry names the enclosing function and target symbol, and each file
  chip is clickable to deep-link into that file's detail. Import-level
  sections remain unchanged and are visually separated.
- **Receiver type inference**: call sites now infer a variable's class from
  `x = new Foo()` assignments and `x: Foo` type annotations; a receiver such
  as `svc.method()` can therefore narrow same-name method candidates across
  files by the inferred parent, improving recall without guessing factory
  returns. Parser v32 re-extracts cached call sites.

### Tests

- 865 cases pass (LANG=en); 4 new cases cover receiver type inference,
  type-driven narrowing and panel section rendering plus real-click deep
  links (stub and real DOM).

## [0.280.0] - 2026-11-28

### Added

- **Call graph in impact analysis**: `repowiki-impact` symbol scope now treats
  functions that call a changed symbol as direct impact (alongside named
  importers). `callImpact` reports resolved call sites separately from
  `symbolReferences`, the risk score gains a `resolved call site(s)` factor,
  and `includeCallGraph=false` restores import-only behavior. The call array
  remains isolated from `edges`, so file-level impact semantics are unchanged.
- **Parent-narrowed attribution**: call sites now record `receiver` and the
  enclosing function's class `parent`; when a method name has several
  candidates, `this.method()` / `super.method()` and `ClassName.method()`
  narrow to the matching class before the uniqueness rule applies. Narrowing
  without a match keeps the ambiguity (never guesses). Parser v31 re-extracts
  cached call sites.

### Fixed

- **Architecture page citation ranges**: complexity hotspots used the raw
  symbol `endLine` even when it exceeded the indexed source line count,
  producing out-of-range `#Lx-Ly` citations that failed `verify:wiki`. The
  deterministic architecture page now clamps every end line to the file's
  recorded line count (unknown counts keep the old unchecked behavior), so
  regenerating the local wiki assets makes the gate pass with 40 tracked
  citations.

### Tests

- 861 cases pass (LANG=en); 7 new cases cover receiver/parent narrowing,
  call-driven direct impact, risk factors, the tool's on/off switch and
  out-of-range citation clamping.

## [0.279.0] - 2026-11-28

### Added

- **Function-level call graph**: `repowiki-index` now records lexical call
  sites per file (`files[].callSites`) and resolves them into an **independent
  `calls` array** (schema v7) using a conservative "unique local definition"
  rule — a call site becomes an edge only when the callee name maps to exactly
  one function/method in the repository (local definitions win; ambiguous or
  unknown targets are never invented). Comments, strings and definition
  signatures are masked; output is bounded (500 sites/file, 20,000 edges).
- The `calls` array is deliberately **isolated from file-level `edges`**:
  PageRank, cycle detection, impact analysis, layer checks, unused-export
  audit, unresolved-import audit and wiki graph digests keep their previous
  semantics. `stats.calls` / `callsAmbiguous` / `callsUnresolved` /
  `callsTruncated` disclose attribution coverage honestly.
- `repowiki-cards callGraph=true` returns `callers`/`callees` for matched
  functions and methods, complementing the import-level `references=true`
  view. Old indexes (v2–v6) stay readable and get an empty call graph in
  memory; parser v30 re-extracts cached call sites.

### Tests

- 854 cases pass (LANG=en); new `test/callgraph.test.js` covers extraction,
  unique-definition attribution, queries, bounds, incremental reuse and the
  edges-isolation invariant. Coverage lines 98.1% / branches 87.86% /
  functions 95.44%.

## [0.278.0] - 2026-11-28

### Added

- **GDScript `extends Base` global class names**: `extends` with an
  identifier (including the `class_name Hero extends Character` form) now
  resolves through a `class_name` → file map, producing an `extends-class`
  edge that carries the base class name as symbol evidence. Built-in bases
  (e.g. `Node2D`) and unknown names build no edge.
- `class_name` symbols are marked `globalName` so the mapping survives cache
  reuse; parser v29 re-parses cached symbols.

### Tests

- 841 cases pass (LANG=en); new symbol/import/index assertions for global
  class-name inheritance.

## [0.277.0] - 2026-11-28

### Added

- **GDScript support** (45th symbol language): `.gd` scripts register
  `class_name`/inner `class`, `func` (methods inside classes), `signal`,
  `var` (including `@export`/`@onready` annotations), `const` and `enum`
  declarations with indentation-derived ranges; `_`-prefixed names are
  non-exported and function-local variables are ignored.
- `preload("res://…")`, `load("res://…")` and `extends "res://…"` resolve to
  indexed `.gd` files relative to the project root (bare relative paths use
  the declaring file's directory); `user://` and absolute paths build no edge.
- `project.godot` contributes the project name and the Godot technology with
  the engine version from `config/features`.

### Tests

- 841 cases pass (LANG=en); new GDScript symbol/import/index assertions.

## [0.276.0] - 2026-11-28

### Added

- **Astro support** (44th symbol language): `.astro` components are indexed
  through their script regions — the leading `--- … ---` frontmatter plus
  `<script>` blocks — with source-aligned line numbers. Frontmatter
  `interface`/`type`/`class`/`function`/exported-`const` declarations become
  symbols, and relative imports resolve to local files/`.astro` components;
  template markup, comments and styles produce neither symbols nor edges
  (unclosed frontmatter is treated as extending to end of file, conservatively).
- `package.json` `astro` dependencies map to the Astro technology, and the
  panel shows an `Astro` language label.

### Tests

- 838 cases pass (LANG=en); new symbol/import/index assertions for Astro
  frontmatter and script blocks.

## [0.275.0] - 2026-11-28

### Added

- **Swift `@_exported import`**: aggregator modules that re-export another
  module's API now produce a `reexport` edge (with submodule forms like
  `@_exported import struct DemoKit.Model`), so file-level impact and
  dependents follow the umbrella chain instead of stopping at the aggregator.
- **Rust `include!("path")`**: literal textual includes now build a local
  file edge (kind `require`, resolved relative to the including file, project
  root escapes rejected); `concat!`/`env!` dynamic paths build no edge.
- **Lua multi-line long-bracket requires**: `require([[
  pkg.mod ]])` is now recognized across lines, and block comments with
  arbitrary `--[=*[ … ]=*]` delimiters are masked correctly.
- Parser v28 re-parses cached imports.

### Tests

- 835 cases pass (LANG=en); new Swift/Rust/Lua extraction and index-edge
  assertions.

## [0.274.0] - 2026-11-28

### Fixed

- **Rust `#[path = "…"] mod foo;`**: explicit module file paths (inline with
  `mod` or on a preceding attribute line, mixed with `#[cfg]`/other
  attributes) are now resolved relative to the declaring file. They produce a
  distinct `mod-path` edge instead of guessing `foo.rs`/`foo/mod.rs`, and
  paths escaping the project root build no edge. A pending `#[path]` expires
  as soon as another code line appears.
- **Lua long-bracket `require`**: `require([[pkg.mod]])` and
  `require([=[pkg.mod]=])` (with or without parentheses) now resolve like
  quoted requires; long-bracket contents are trimmed and empty specs are
  skipped.
- Parser v27 re-parses cached imports.

### Tests

- 833 cases pass (LANG=en); new Rust attribute-path extraction/index
  assertions and Lua long-bracket extraction cases.

## [0.273.0] - 2026-11-28

### Fixed

- **Dart wildcard visibility**: a bare `import 'lib.dart';` used to attribute
  every symbol of the library, including `_`-prefixed private declarations and
  class members that are never imported. References, lexical usage importers
  and symbol impact now expand the wildcard to the library's public top-level
  declarations only; `hide` edges use the same importable set before removing
  hidden names. Rust/Go behavior from v0.272.0 is unchanged.

### Tests

- 832 cases pass (LANG=en); new Dart wildcard reference/usage/impact
  assertions and updated `hide` expectations.

## [0.272.0] - 2026-11-28

### Fixed

- **Rust/Go wildcard visibility**: `use a::*` (including `pub use a::*`) and
  Go dot imports (`import . "pkg"`) used to attribute every symbol of the
  target file, including private items and impl/receiver methods, which are
  not importable. References, lexical usage importers and symbol impact now
  expand the wildcard to the target's exported module-level names; methods
  and `exported: false` symbols no longer receive potential references.
- Wildcards targeting a re-export barrel keep the `*` form so downstream
  re-exported symbols are still found (Rust glob re-export chains stay
  intact), and indexes without symbol tables keep the conservative `*`
  behavior.

### Tests

- 829 cases pass (LANG=en); new reference, usage-importer and symbol-impact
  assertions for Rust/Go wildcard visibility plus a Rust star re-export
  chain regression test.

## [0.271.0] - 2026-11-28

### Added

- **Dart same-library usage scans**: the main library file and its `part`
  files are one library and can use each other's declarations without any
  import edge. Usage evidence now scans those siblings too: querying a
  symbol declared in a generated `*.g.dart` part finds calls made from the
  library file (and vice versa), while the sibling files stay out of the
  reported importer list because `part` is not an import.
- Sibling scans have their own budget (`MAX_LIBRARY_FILES = 10`, path-sorted)
  and never consume the 20-importer cap; overflow marks the symbol as
  truncated. `repowiki-cards`, `repowiki-context` and `repowiki-impact`
  share the behavior.

### Tests

- 825 cases pass (LANG=en); new grouping/importer-purity unit tests and an
  end-to-end cards usage test for a Dart part library.

## [0.270.0] - 2026-11-28

### Added

- **Dart `part` library merging**: `part 'x.dart';` now produces a distinct
  `part` edge, and the library file acts as a star re-export barrel. Named or
  wildcard imports of the library resolve declarations that live in part
  files for references, lexical usages and symbol impact, so generated
  `*.g.dart` symbols are attributed to the part file instead of the library.
  `part of` creates no reverse edge, keeping the file graph acyclic.
- Parser v26 re-parses cached imports.

### Tests

- 822 cases pass (LANG=en); new extraction, index-level reference and usage
  assertions for part-declared symbols.

## [0.269.0] - 2026-11-28

### Changed

- **C# `using static`**: `using static System.Math;` and
  `global using static …` now record `*` potential references instead of the
  class name, matching Java/Groovy static wildcards: references and impact
  treat every static member as potentially used while the edge still points
  at the class file.
- **C# `global::` qualifiers**: `using global::A.B;` and
  `using Json = global::A.B.Json;` used to be dropped entirely; the qualifier
  is now stripped before parsing so the edge and alias survive.
- **Kotlin type wildcards**: `import a.b.C.*` is now resolved against the
  symbol table. When the prefix maps to a file declaring a matching
  class/object/interface/type, the edge targets that type's file and records
  `*` potential member references; plain package wildcards keep their
  representative file edge without invented symbols.
- Parser v25 re-parses cached imports.

### Tests

- 820 cases pass (LANG=en); new extraction assertions for static
  `using`/`global::` forms and an index-level Kotlin type-vs-package wildcard
  test.

## [0.268.0] - 2026-11-28

### Fixed

- **Groovy import semantics**: `import static a.b.C.*` and `import a.b.*`
  were truncated into bogus specs because `*` stopped the identifier match.
  Static wildcards now record `*` potential references, plain package
  wildcards keep a package-level edge without invented types, and
  `import a.b.C as D` records the original name plus local binding.
  Parser v24 re-parses cached imports.

### Tests

- 817 cases pass (LANG=en); updated extraction assertions for static/plain
  wildcards and `as` aliases.

## [0.267.0] - 2026-11-28

### Fixed

- **PHP grouped function/const imports**: mixed group-use entries
  (`use App\{function format, const VERSION, Clock as Time};`) used to skip
  the `function`/`const` entries because the modifier was parsed as part of
  the name. The modifier is now stripped before recording, so functions and
  constants get symbol evidence and grouped `as` aliases keep working.
  Parser v23 re-parses cached imports.

### Tests

- 817 cases pass (LANG=en); new grouped function/const extraction and alias
  assertions.

## [0.266.0] - 2026-11-28

### Changed

- **Java static imports**: `import static a.b.C.member;` used to point at the
  full member path (which rarely resolves) and record the class name. It now
  points the edge at the class file and records the member name, so
  references and impact are member-precise; `import static a.b.C.*;` becomes
  `*` potential references, while plain wildcard imports stay file-level.
  Parser v22 re-parses cached imports.

### Tests

- 817 cases pass (LANG=en); updated extraction and real-index assertions for
  static member/wildcard imports.

## [0.265.0] - 2026-11-28

### Fixed

- **Rust `use a::b::{self}`**: `self` inside a use group used to produce a
  phantom `a::b::self` specifier with no imported name, so the module import
  could not resolve. It now resolves to `a::b` with the module name as the
  imported symbol; `{self as local}` records the local alias. Parser v21
  re-parses cached imports.

### Tests

- 817 cases pass (LANG=en); new assertions for `{self}`/`{self as local}`
  paths, names and aliases.

## [0.264.0] - 2026-11-28

### Fixed

- **`export * as ns` re-exports**: `export * as ns from './a'` creates only a
  namespace object on the barrel, but it was recorded as a star re-export,
  so downstream named imports could be attributed to `./a`'s symbols. It now
  records no symbol names; `export * from './a'` keeps expanding exports.
  Parser v20 re-parses cached imports.

### Tests

- 817 cases pass (LANG=en); new extraction and barrel-attribution tests for
  namespace re-exports.

## [0.263.0] - 2026-11-28

### Added

- **Dart import visibility**: imports/exports without combinators now record
  `*` (potential references for imports, star re-exports for exports);
  `show A, B` stays precise; `hide X` records the exclusion list in edge
  `hidden`, and references/usage scans subtract it from the target's
  symbols. `show … hide …` lets hide win, `part` claims no symbol
  references, `as` prefixes do not change visibility, and parser v19
  re-parses cached imports.

### Tests

- 816 cases pass (LANG=en); new Dart combinator extraction, hide-aware
  reference merging and usage-importer filtering tests.

## [0.262.0] - 2026-11-28

### Added

- **Go import semantics**: aliased imports (`import f "x/y"`) keep the
  package name for attribution and record the local binding in edge
  `aliases`, so lexical usage scans search `f`; dot imports (`. "x/y"`)
  become `*` potential references; blank imports (`_ "x/y"`) keep the
  dependency edge but no longer claim a symbol reference. Parser v18
  re-parses cached imports.

### Tests

- 813 cases pass (LANG=en); Go alias/dot/blank assertions plus real-index
  edge checks.

## [0.261.0] - 2026-11-28

### Fixed

- **PHP/Scala import-alias attribution**: Scala renames (`import a.b.C as D`,
  grouped `{C => D}` and Scala 3 `{C as D}`) used to emit the alias as the
  imported symbol, so references and impact could never match the real
  definition. Renames now keep the original name and record the local binding
  in edge `aliases`; `=> _`/`as _` hides a name instead of importing it.
- PHP `use A\B\C as D;` (single and grouped `{C as D}`) records the original
  name plus local binding, so lexical usage scans search the alias.

### Tests

- 813 cases pass (LANG=en); PHP/Scala alias assertions plus real-index edge
  propagation; parser v17 re-parses cached imports.

## [0.260.0] - 2026-11-28

### Added

- **C#/Kotlin import aliases**: `using Alias = App.Models.User;` and Kotlin
  `import a.b.C as D` keep the original symbol name for references and
  impact, and record the local binding in edge `aliases` so lexical usage
  scans search the alias instead of the definition name. `using static` and
  wildcard imports stay alias-free, and generic/tuple C# aliases are not
  guessed. Parser v16 re-parses cached imports.

### Tests

- 813 cases pass (LANG=en); new assertions for C#/Kotlin alias metadata,
  edge propagation and unsupported alias shapes.

## [0.259.0] - 2026-11-28

### Added

- **Python `__all__` star visibility**: module-level `__all__` (`=`/`+=`,
  multi-line lists/tuples, `append`/`extend`) and underscore-prefixed names
  now decide what `from x import *` exposes. Star-barrel references and
  usage scans only attribute visible names, so excluded symbols no longer
  receive potential references, and `__all__` declaration lines are skipped
  as usage sites.
- Parser v15 re-parses cached symbols.

### Tests

- 812 cases pass (LANG=en); new coverage for `__all__` parsing (`=`/`+=`/
  `append`), star-visibility filtering in references/usages and a real-index
  cards integration including an excluded symbol.

## [0.258.0] - 2026-11-28

### Added

- **Import alias evidence**: JS/TS `import { parse as parseValue }` and Rust
  `use …::Foo as Bar` now record the original target name plus the local
  binding in edge `aliases`. References, impact and symbol attribution keep
  the original name, while lexical usage scans search the local alias.
- Re-export/`pub use` alias metadata is never treated as an importer's local
  binding; parser v14 re-parses cached imports.

### Tests

- 809 cases pass (LANG=en); new coverage for JS/Rust alias metadata,
  alias-local usage scanning and a real-index cards integration.

## [0.257.0] - 2026-11-28

### Added

- **Default imports through barrels**: `import Btn from './index'` resolves
  through an `export { default }` barrel to the real default symbol, and
  aliased default imports (`import Btn from './Button'`) store the local
  binding in edge `aliases` so lexical usage scans search `Btn` instead of
  the definition name.
- **ES semantics preserved**: `export *` never forwards a default; markers
  that cannot be resolved still degrade to file-level edges, and aliases
  never become invented symbols.

### Tests

- 807 cases pass (LANG=en); new coverage for default import markers,
  aliased defaults, barrel chains, `export *` rejection and a real-index
  cards integration.

## [0.256.0] - 2026-11-28

### Added

- **tsconfig/jsconfig `extends`**: relative base configs (single string or
  array, up to 5 hops) now contribute `baseUrl`/`paths`. Child `paths`
  replace parent entries, inherited patterns keep the directory where they
  were declared, and extends arrays follow TypeScript's later-wins order.
- Package-name extends are never read from `node_modules`; configs that are
  only used as a base do not apply standalone unless they are
  `tsconfig.json`/`jsconfig.json`; cycles and depth caps degrade silently.

### Tests

- 805 cases pass (LANG=en); new coverage for inherited aliases, child
  overrides, extends arrays and base-config non-leakage.

## [0.255.0] - 2026-11-28

### Added

- **Default-export re-exports**: named `export default function`/`class`/
  `interface` declarations are marked as the file's default symbol, so
  `export { default as Button } from './Button'` and
  `export { default } from './Button'` resolve to the real named symbol in
  references, lexical usages and symbol impact.
- Anonymous default exports remain unindexed (no invented `default`
  symbol); parser v13 re-parses cached symbols.

### Tests

- 802 cases pass (LANG=en); new coverage for default markers, default
  re-export references and a real-index cards integration.

## [0.254.0] - 2026-11-28

### Added

- **Aliased re-exports**: JS/TS `export { parse as parseValue } from`,
  Python `from .core import parse as parse_value` and Rust
  `pub use … as Renamed` now carry the original→exported mapping on index
  edges. References and symbol impact attribute consumers to the original
  symbol, and lexical usage scans search the importer's actual local name
  (aliases) instead of the definition name.
- **No fabricated targets**: an alias only resolves when the target file
  really defines the original name; alias names never become synthetic
  symbols. Parser v12 re-parses cached imports.

### Tests

- 799 cases pass (LANG=en); new coverage for JS/Python/Rust alias
  extraction and metadata, alias references/usages, alias-aware lexical
  scanning and a real-index cards integration.

## [0.253.0] - 2026-11-28

### Added

- **Rust `pub use` re-exports**: `pub use` (including `pub use …::*`) is now
  recorded as a `reexport` edge, so references, lexical usages and symbol
  impact follow `use crate::Foo` through the crate entry to the defining
  module.
- **Precise crate-entry fallback**: when a `crate::` module path does not
  resolve to a file, the resolver falls back to `lib.rs`/`main.rs` only when
  that entry publicly defines or re-exports the requested name; typos and
  external paths stay edge-free. Parser v11 re-parses cached imports.

### Tests

- 794 cases pass (LANG=en); new coverage for Rust `pub use` extraction,
  star re-exports, entry fallback, references/usages and a real-index cards
  integration.

## [0.252.0] - 2026-11-28

### Added

- **Python package barrels**: named `from .core import parse` and star
  `from .core import *` imports in `pkg/__init__.py` now act as re-exports,
  so `from pkg import parse` resolves to `pkg/core.py` in references,
  lexical usages and symbol impact. Python module-level symbols are treated
  as importable despite the language's `exported: false` convention, and
  methods are excluded.
- **Python star imports preserved**: `from x import *` now records `*`
  instead of being dropped, powering both potential references and barrel
  resolution; `__all__` filtering is not guessed (lexical scans confirm
  actual uses). Parser v10 re-parses cached imports.

### Tests

- 789 cases pass (LANG=en); new coverage for Python star extraction,
  package-barrel references/usages and a real-index cards integration.

## [0.251.0] - 2026-11-28

### Added

- **Barrel-aware symbol impact**: `repowiki-impact` symbol scope now treats
  importers that reach the changed symbol through an `export * from` or
  same-name re-export barrel (and the intermediate re-exporting barrels) as
  direct impact instead of the next transitive hop. Symbol references and
  lexical usage evidence keep the barrel import line.
- Shared `reexportImportSites` in `src/reexports.js` now powers the usages,
  references and impact paths; `computeSymbolImpact` accepts the index file
  entries as an optional fifth argument.

### Tests

- 784 cases pass (LANG=en); unit coverage for multi-hop barrel impact plus a
  real-index `repowiki-impact` integration (direct counts, references,
  usages).

## [0.250.0] - 2026-11-28

### Added

- **Barrel re-export chains**: `repowiki-cards references` and `usages` now
  resolve named imports through `export * from` and same-name
  `export { x } from` barrels (up to 4 hops), attributing the final importer
  to the defining file. A barrel's own export shadows star re-exports,
  ambiguous star origins are skipped, and re-export edges are not reported
  as usage sites.
- **Edge kinds preserved**: the indexer now stores the reference form
  (`import`/`export-from`/`require`/`mod`) instead of collapsing everything
  to `import`, so barrels can be distinguished from namespace imports;
  existing consumers that only read endpoints/symbols are unaffected.

### Changed

- `usageImporters`, `collectSymbolUsages`, `repowiki-impact` usage evidence
  and the cards/context tools accept the index file entries to resolve
  barrels; shared logic lives in `src/reexports.js`.

### Tests

- 782 cases pass (LANG=en); new coverage for single/multi-hop barrels,
  named re-exports, local shadowing, ambiguous origins, wildcard importers,
  edge-kind preservation and a real-index cards integration.

## [0.249.0] - 2026-11-28

### Added

- **MATLAB indexing (43rd language)**: `.m` files classified as MATLAB by
  content now expose `function` declarations (multi-output `[a,b] = f`,
  single-output and no-output forms), nested/local functions (nested ones
  carry `parent` and are non-exported), `classdef` classes, `properties`
  block members as variables (private blocks non-exported) and `methods`
  block functions as methods whose `parent` is the class (private method
  blocks non-exported).
- **MATLAB masking and ranges**: `%` line comments, `%{…%}` block comments
  and single/double-quoted strings are masked, with transpose-aware single
  quotes (`x'` is not a string). Ranges balance `end` across
  `if`/`for`/`while`/`switch`/`try`/`spmd`/`arguments`, compact
  `if x, y; end` lines, and end-less function files stop before the next
  same-indent `function`.
- **Language-onboarding guard**: `matlab` joins `SYMBOL_LANGUAGES` so the
  prompt fence and panel label cannot silently drift; `.m` still classifies
  as Objective-C unless MATLAB markers are present.

### Tests

- 775 cases pass (LANG=en); new MATLAB extractor coverage (masking,
  transpose, nested functions, compact blocks, class properties/methods and
  private blocks) plus a real-index assertion.

## [0.248.0] - 2026-11-28

### Added

- **SwiftPM local packages**: `Package.swift` `.package(path: "../LocalCore")`
  entries now count toward `dependencyCounts.swiftpm` alongside remote `url:`
  packages, using the directory basename (lowercased, trailing slashes
  stripped). Local package names are never mapped to a guessed technology;
  the verified `SWIFT_TECH` map still applies to remote repositories only.

### Tests

- 773 cases pass (LANG=en and LANG=zh); new coverage for mixed remote/local
  Package.swift dependencies and the no-guessed-technology rule.

## [0.247.0] - 2026-11-28

### Added

- **JSON podspec metadata**: `*.podspec.json` files (CocoaPods JSON specs) are
  now collected and parsed alongside Ruby `*.podspec`: `name`/`version`,
  top-level `dependencies` and `subspecs[].dependencies` feed
  `dependencyCounts.cocoapods` and the verified iOS tech map. Malformed JSON
  contributes zero instead of throwing, and the shared 20-file nested cap
  applies to both formats.

### Tests

- 772 cases pass (LANG=en and LANG=zh); new coverage for JSON podspec
  name/version/dependencies/subspecs, malformed JSON and indexer aggregation
  next to Ruby podspecs.

## [0.246.0] - 2026-11-28

### Added

- **Conservative default-import resolution**: JS/TS default imports now record
  a temporary `default:Local` marker at extraction time. After the index has
  every file's symbols, the marker is replaced with a real symbol name only
  when the target file exports a symbol whose name equals the local binding;
  otherwise the marker is dropped and the file-level edge remains. Aliases,
  anonymous default exports and "single export" guesses are never treated as
  symbol evidence.

### Tests

- 771 cases pass (LANG=en and LANG=zh); new coverage for default-import
  markers (plain and mixed with named/namespace clauses), same-name resolution
  through the indexer and the alias case that must stay file-level.

## [0.245.0] - 2026-11-28

### Added

- **Usage evidence in context packs**: `repowiki-context usages=true` runs the
  same bounded usage collector as `repowiki-cards` for resolved symbol anchors
  (direct named/namespace importers plus the defining file, definition range
  excluded). Usage summaries, up to two example sites per symbol and
  unreadable-file warnings are appended to the pack's relations section, and
  structured `usages` entries with `usagesSkipped`/`usagesSkippedFiles`/
  `usagesTruncated` are returned.
- **Shared collector**: `collectSymbolUsages` and `MAX_USAGE_TARGETS` moved
  from the cards tool into `src/usages.js`, so both tools share one
  implementation and budget policy.

### Tests

- 770 cases pass (LANG=en and LANG=zh; the context symbol-anchor test now also
  covers `usages=true`, structured entries and rendered usage lines).

## [0.244.0] - 2026-11-28

### Added

- **Podspec metadata**: root and nested `*.podspec` files (bounded at 20) now
  contribute `s.name`/`s.version` project metadata, `dependencyCounts.cocoapods`
  and the verified iOS technology map. Dependencies declared with
  `s.dependency` and inside `subspec` blocks (`sp.dependency`) are both
  counted, optional version constraints are kept on the technology entry, and
  commented declarations are ignored.

### Tests

- 770 cases pass (LANG=en and LANG=zh); new coverage for podspec name/version/
  dependencies (including subspecs and commented lines) and root + nested
  podspec aggregation through the indexer.

## [0.243.0] - 2026-11-28

### Added

- **Wildcard reference evidence**: `import * as ns from './a'` and
  `export * from './a'` now record `*` in `edge.symbols` instead of being
  dropped as side-effect imports. `repowiki-cards references=true` merges `*`
  into every symbol of the target as a potential reference (sorted with named
  references), `repowiki-cards usages=true` scans namespace importers
  lexically (so `ns.parse()` is confirmed while an unused namespace import
  stays silent), and symbol-scoped `repowiki-impact` counts namespace
  importers as direct impact for the selected symbols. Default imports remain
  file-level only (no name guessing).

### Tests

- 768 cases pass (LANG=en and LANG=zh); new coverage for `export *` symbol
  extraction, wildcard reference merging, wildcard importer selection,
  namespace-import direct impact and the cards end-to-end chain.

## [0.242.0] - 2026-11-28

### Added

- **Local usage scans in `repowiki-cards`**: `usages=true` now also scans the
  symbol's defining file, so same-file calls are reported next to importer
  usages. The definition range is excluded with exact line ranges
  (`findSymbolUsages` gained `skipRanges`), so the definition text and
  recursive references are not counted as evidence. Defining files do not
  consume the 20-importer-file cap; they are read in addition (at most five).

### Tests

- 765 cases pass (LANG=en and LANG=zh); new coverage for `skipRanges`
  (definition body excluded, malformed ranges ignored), same-file usage in the
  cards tool and the adjusted file-cap accounting (20 importers + 1 defining
  file).

## [0.241.0] - 2026-11-28

### Added

- **Panel architecture-baseline row**: the single-workspace view now loads
  `.dsh-repowiki/arch-baseline.json` and shows new/resolved cycle groups
  (current strongly connected components compared with the baseline
  signatures), the baseline architecture score and the recorded
  duplicate/high-complexity/max-complexity ceilings. New-cycle examples appear
  in the tooltip. The row is hidden when the baseline is missing, and a
  corrupt or oversized baseline never blocks the panel.
- **Shared SCC cache**: cycle analysis is memoized per index object, so the
  `⟲` badge computation and the baseline comparison reuse one Tarjan pass.

### Tests

- 764 cases pass (LANG=en and LANG=zh); new DOM coverage for the baseline row
  (new cycle, score, ceilings) and for the no-baseline case where the row must
  stay hidden.

## [0.240.0] - 2026-11-28

### Added

- **CocoaPods/Carthage metadata**: root and nested `Podfile` (`pod 'Name',
  '~> 1.0'`, comments, local `:path` pods, sub-specs like `Firebase/Core`) and
  `Cartfile`/`Cartfile.private` (`github`/`git`/`binary` lines) now feed
  `dependencyCounts.cocoapods` and `dependencyCounts.carthage` plus a small
  verified technology map (AFNetworking, Alamofire, Firebase, SnapKit,
  ReactiveCocoa, Quick, …). Nested manifests are bounded (20 each) and read
  alongside the root ones.
- **XCTest-aware affected tests**: `*Tests.m`/`*Tests.mm`/`*Spec.m` are now
  recognized as test files, so `repowiki-impact` routes Objective-C test
  targets into `affectedTests` and the verification recommendations instead of
  listing them as ordinary source.

### Tests

- 763 cases pass (LANG=en and LANG=zh); new coverage for Podfile parsing
  (versions, sub-specs, local paths, comments), Cartfile parsing
  (github/git/binary), nested manifest aggregation and Objective-C test-path
  recognition.

## [0.239.0] - 2026-11-28

### Added

- **Objective-C indexing (42nd language)**: `.m`/`.mm` files are indexed.
  `@interface`/`@implementation` become classes (class extensions
  `@interface Foo ()` keep their members non-exported; categories collapse to
  the owning class), `@protocol` becomes an interface, `-`/`+` methods carry
  full selectors (`insert:at:`), prototypes end at `;` while implementations
  span their brace block, and `@property` declarations become variables
  (block properties `(^name)` included). C/C++ declarations in the same file
  are merged, so structs, typedefs and functions are not lost.
- **Content-based classification for shared extensions**: `.h` files with
  `@interface`/`@protocol`/`@property` are reclassified as Objective-C without
  dropping their C symbols; `.m` files written in MATLAB (`function`/
  `classdef` or a line-leading `%`) are classified as `matlab` and never
  mislabelled as Objective-C. `.mm` is Objective-C++ by extension.
- **Objective-C dependency edges**: `#import "…"`/`#include "…"` resolve from
  the importing file's directory through `include`/`src`/`inc` roots, while
  angle-bracket framework headers stay edge-free; `@import Module;` is a module
  import and creates no file edge.

### Tests

- 760 cases pass (LANG=en and LANG=zh); new coverage for protocol/class/
  extension ranges, selectors and method bodies, block properties, merged C
  declarations, `#import` extraction, `.h` content reclassification, MATLAB
  `.m` classification and Objective-C++ edges.

## [0.238.0] - 2026-11-28

### Added

- **Usage evidence in `repowiki-cards`**: `usages=true` answers "where is this
  symbol used" for matched symbols. It combines import-level evidence
  (`edge.symbols`) with identifier-boundary matches in importer sources,
  excluding import statements/blocks and whole-line comments, and returns
  `symbolUsages` entries with the defining file, importer import sites
  (`{path, line}`), usage sites (`{path, line, text}`), scanned-file count and
  unreadable importers. The scan is bounded to 5 symbols, 20 importer files
  and 100 sites (10 per symbol).
- **Honest incompleteness**: unreadable importers are listed as unknown (not
  unused), symbols and files beyond the caps are counted
  (`symbolUsagesSkipped`, `symbolUsagesSkippedFiles`), and per-symbol
  `truncated` marks evidence limited by a site/file cap. Languages whose
  import edges carry no named symbols yield no importer evidence instead of a
  false zero.

### Tests

- 756 cases pass (LANG=en and LANG=zh); new coverage for usage sites with
  comment/import exclusion, unreadable importers, the 5-symbol target cap,
  the per-symbol site cap, the 20-file cap and docs-target emptiness.

## [0.237.0] - 2026-11-28

### Added

- **Verilog and SystemVerilog indexing (40th/41st languages)**: `.v`/`.vh`
  and `.sv`/`.svh` files are now indexed. `module`, `interface`,
  `interface class`, `package`, `program` and `class` declarations become
  containers with `end*`-matched ranges (one-line blocks included);
  `function`/`task` declarations handle `automatic`/`static`/`virtual`/
  `local`/`protected` modifiers, out-of-class `C::f` definitions (method with
  `parent`) and `extern`/`pure virtual` prototypes that keep their
  declaration-header range. `typedef` (enum/struct/union bodies and simple
  aliases) becomes a type, and container-level `parameter`/`localparam`
  (`parameter type` → type) plus `` `define `` macros are indexed. Multi-line
  headers, `#(...)` parameter lists and brace-bearing typedefs produce correct
  ranges, while `//`/`/* */` comments, strings and `` `define `` continuations
  are masked so they cannot fabricate symbols.
- **Verilog dependency edges**: `` `include "..." `` resolves from the
  importing file's directory through `include`/`inc`/`src`/`rtl`/`hdl` roots
  and the project root (angle-bracket includes skip the file directory), and
  SystemVerilog `import pkg::*;` / `import pkg::sym;` resolve through a
  package/module/interface/class name map. External headers and packages stay
  edge-free.
- **Coq disambiguation**: `.v` is shared with Coq, so files with Coq
  declarations and no HDL structural markers are classified as `coq` (indexed
  without symbols) instead of being misread as Verilog; the panel shows a
  readable `Coq`/`Verilog`/`SystemVerilog` label.

### Tests

- 753 cases pass (LANG=en and LANG=zh); new coverage for
  package/typedef/parameter/function/task ranges, class/interface prototypes,
  out-of-class definitions, comment/string/macro-continuation shielding,
  unclosed-block ranges, `include`/`import` extraction and resolution, and the
  `.v` Coq content check.

## [0.236.0] - 2026-11-28

### Added

- **Architecture context in `repowiki-impact`**: the blast-radius report now
  also answers "what does this change mean architecturally" using the same
  layer rules as `repowiki-status` and `verify:arch`: declared layers with
  indexed file counts, the layers of the changed files, impacted dependents
  grouped by layer, cross-layer import edges between changed and impacted
  files (exact counts per layer pair) and high-complexity functions inside
  the changed files (exact total plus a bounded list). Rendered as an
  `Architecture:` line, explained in hints and exposed as `architecture` in
  the JSON output.
- **Shared layer assignment**: `assignLayer` is now exported from
  `src/layers.js` (longest prefix wins), so status, the ratchet gate and
  impact cannot disagree about which layer a file belongs to.

### Tests

- 748 cases pass (LANG=en and LANG=zh); new coverage for layer assignment,
  cross-layer impact filtering (only changed↔impacted edges), hotspot
  totals and the impact tool wiring.

## [0.235.0] - 2026-11-28

### Added

- **Deterministic architecture Wiki page**: every `repowiki-generate` run
  now writes a fixed `architecture` page before the module/theme pages. It
  summarizes declared layers with exact cross-layer pairs and example
  edges, import cycle groups (with a representative route), fan-in and
  PageRank entry points, duplicate-code candidates, complexity hotspots,
  unresolved relative imports and the architecture baseline status
  (missing / unusable / clean / regressions). The page is built without a
  model from the same facts `repowiki-status` and `verify:arch` use, so its
  numbers cannot drift from those tools, and it is localized (zh/en).
- **Indexed-path citations with line ranges**: the architecture page cites
  files from the index (not only carded files) and uses symbol-derived
  `#Lx-Ly` ranges for hotspots and unresolved imports; every citation gets
  a content digest, so `verify:wiki --strict` covers the page like any
  other. The fixed slug is reserved: a theme page that also chooses
  `architecture` is renamed and reported in `renamed`.
- **Freshness requires the architecture page**: the incremental short
  circuit now checks that the manifest lists `architecture`, so upgrading
  an existing wiki backfills the page instead of skipping forever.

### Fixed

- **`verify:wiki` ignored dependency edges in the structure digest**:
  `loadIndex` returned only `files`, so `wikiGraphText` saw an empty edge
  list and every repository with import edges was reported as
  `wiki/stale-graph`. The loader now passes `edges` through; a regression
  test covers an index with edges that must verify as fresh.

### Tests

- 742 cases pass (LANG=en and LANG=zh); new coverage for the architecture
  page sections, determinism, localization, four baseline states, the
  reserved slug, and an end-to-end generate → `verify:wiki --strict` run.

## [0.234.0] - 2026-11-28

### Added

- **Ada indexing (39th language)**: `.ads`/`.adb` files are now indexed.
  Packages (`package`/`package body`, nested packages and dotted child
  units keep their owner as `parent`), `procedure`/`function`
  (declarations end at the header, bodies at `end [Name];`; expression
  functions `is (…)`, `is separate` and `renames` are not expanded),
  `type`/`subtype`/`task type`/`protected type` (records span
  `end record;`), and package-level object declarations. Declarations
  inside a `private` part are non-exported. `--` comments and
  double-quoted strings (`""` escapes) are masked; `end
  if/loop/case/record/select/block` never closes a unit, and anonymous
  `declare … begin … end;` blocks are tracked separately so their `end;`
  cannot close the enclosing subprogram.
- **Ada `with` edges**: `with`, `limited with` and `private with` unit
  names resolve case-insensitively through a unit map built from GNAT
  file names (dashed `Parent-Child.ads` and directory-form
  `src/parent/child.ads` both map to `Parent.Child`), preferring the spec
  over the body and falling back to a body-only unit; `use` clauses and
  generic formal subprograms (`with function …`) create no edges, and
  external standard-library crates stay edge-free.

### Tests

- 734 cases pass (LANG=en and LANG=zh); new coverage for packages,
  records, subprogram declarations vs bodies, private parts, declare
  blocks, generic formal parts, masking, unit-name resolution and
  dotted child-unit conventions.

## [0.233.0] - 2026-11-28

### Added

- **`repowiki-status` compares against the architecture baseline**: the tool
  now builds the same fact snapshot as `verify:arch`
  (`architectureFactsSnapshot`) from the cycles, layer pairs, unresolved
  imports, duplicates, complexity and fan-in it already computed, reads
  `.dsh-repowiki/arch-baseline.json`, and reports `archBaseline`
  (`exists`, `schemaVersion`, `ok`, `regressionTotal`, bounded
  `regressions` with stable kinds, `improvements`) plus a one-line
  `Arch baseline:` summary. New regressions add a warning; an invalid or
  unsupported baseline is reported as unusable instead of crashing; a
  missing baseline stays silent apart from the line. Baseline warnings are
  excluded from the hygiene component so a ratchet failure does not
  double-penalize the health score.
- **Exact high-complexity totals**: `computeComplexity` now returns
  `highTotal` (exact) alongside the bounded `high` list, and status uses it
  in the warning, the rendered line, the health input and the baseline
  ceiling, so a project with more than ten high-complexity functions no
  longer reports "10".
- **Exact per-layer-pair counts**: `evaluateLayers` returns `pairs`
  (`from → to` counts) that are never truncated, so status and the CI gate
  compare identical numbers even when the violation detail list is capped.

### Tests

- 728 cases pass (LANG=en and LANG=zh); new coverage for `highTotal`,
  truncation-proof layer pairs, facts-snapshot parity between status and
  the CLI, and status baseline states (missing, matching, regressed,
  invalid JSON, unsupported version).

## [0.232.0] - 2026-11-28

### Added

- **Architecture baseline ratchet (`verify:arch`)**: `scripts/verify-arch.mjs`
  snapshots the architecture facts that already drive `repowiki-status`
  (import cycle groups, per-pair cross-layer violations from plan layers,
  unresolved relative imports, duplicate-block count, high-complexity
  function count and max complexity, plus the health architecture
  component score) into `.dsh-repowiki/arch-baseline.json` and fails only
  on **new** regressions: unknown cycle groups, new or larger layer pairs,
  new unresolved imports, ceilings above the baseline and a lower
  architecture score. Fixed findings are reported as "tighten the
  baseline" hints and `--update` rewrites the file; `--require` fails when
  no baseline exists, `--json` emits stable problem codes (`index/*`,
  `plan/*`, `baseline/*`) plus structured `regressions`/`improvements`, and
  exit codes stay 0/1/2 like `verify:wiki`.
- **Deterministic baseline files**: every list is sorted and deduplicated
  and the baseline carries no timestamps, so re-running `--update` on
  unchanged sources produces a byte-identical file and Git diffs only show
  real changes. Snapshots record the analysis thresholds in effect, cap
  long lists (200 cycle groups, 200 unresolved imports, 100 layer pairs)
  and mark truncation so a capped baseline cannot silently hide new issues.

### Tests

- 720 cases pass (LANG=en and LANG=zh); new coverage for the snapshot,
  normalization (junk entries, unsupported versions, missing ceilings),
  every ratchet branch, plan-layer regressions, duplicate ceilings,
  untrusted index paths and the CLI/report contract.

## [0.231.0] - 2026-11-28

### Added

- **F# indexing (38th language)**: `namespace`/`module` declarations
  (nested modules keep their namespace as `parent`), `type` definitions
  mapped to class (explicit `class … end`, constructor form), interface
  (explicit `interface`) or type (records, unions, abbreviations),
  `member`/`abstract member`/`override` with `parent` ownership, and
  `let` bindings classified as function (with parameters) or variable.
  Ranges follow `end` or indentation, and `//`, nested `(* … *)`,
  quoted and triple-quoted strings are masked.
- **F# `open` edges**: `open Foo.Bar` and `open type Foo.Bar` resolve
  through a namespace/module map with exact then segment-prefix fallback;
  `Parent.Module` aliases are registered so `open Demo.Core.Math` finds
  `module Math` declared under `namespace Demo.Core`. External
  namespaces stay edge-free.

### Tests

- 688 cases pass (LANG=en and LANG=zh); new coverage for namespaces,
  modules, classes, records, unions, members, overrides, let bindings,
  indentation ranges, string masking and `open` resolution.

## [0.230.0] - 2026-11-28

### Added

- **Configurable analysis thresholds**: the plan now accepts
  `complexityThreshold` (1–100, default 15), `duplicateMinLines`
  (4–50, default 8) and `maxStatusSourceFiles` (20–500, default 150).
  Out-of-range integers clamp to the nearest bound, non-integers fall
  back to the defaults, and the values actually applied are reported by
  `status.complexity.threshold` and `status.duplicates.windowLines`.
- **Single source of defaults**: the default constants stay in
  `complexity.js`/`duplicates.js` and `config.js` imports them, so the
  plan defaults and the analyzers cannot drift apart.

### Tests

- 685 cases pass (LANG=en and LANG=zh); new coverage for custom values,
  clamping, invalid fallbacks and status integration showing the applied
  threshold/window.

## [0.229.0] - 2026-11-28

### Added

- **Broken relative imports**: `repowiki-status` compares every indexed
  import record with the resolved edge table and reports relative
  specifiers (starting with `.`) that produced no edge — usually a wrong
  path, an excluded target or an unsupported extension. Bare package
  imports are deliberately out of scope, so the report stays actionable.
- **Reporting**: `status.unresolved` carries the exact total, the number
  of relative imports considered and up to 50 `path`/`line`/`specifier`
  details; a positive total raises a warning and adds an
  `Unresolved imports:` line to the text report.

### Tests

- 683 cases pass (LANG=en and LANG=zh); new coverage for resolved versus
  missing edges, non-relative/bare specifiers, missing line numbers,
  bounded details with exact totals and status integration.

## [0.228.0] - 2026-11-28

### Changed

- **Health score signals**: the architecture component now also counts
  plan layer violations (5 points each, cap 30), cross-file duplicate
  blocks (3 each, cap 20) and high-complexity functions (2 each, cap 20),
  alongside cycles and the top fan-in hub. Each signal also appears as a
  ranked issue, and the component detail names the counts.
- **Backward-compatible inputs**: the three new inputs are optional; when
  absent the score is identical to previous releases, so callers that do
  not compute them (or older call sites) are unaffected.

### Tests

- 679 cases pass (LANG=en and LANG=zh); new coverage for the penalty
  arithmetic, caps (architecture floor 30 for the new signals), component
  detail strings and issue entries.

## [0.227.0] - 2026-11-28

### Added

- **Complexity estimates**: the bounded source read already used by
  duplicate detection also feeds a function-level cyclomatic estimate —
  every indexed `function`/`method` symbol range counts line-prefixed
  branch keywords (`if`/`for`/`while`/`case`/`catch`/`when`/`elif`/
  `elseif`/`except`/`match`) plus `&&`/`||`, with complexity = 1 +
  branches.
- **Reporting**: `status.complexity` returns the scored function count,
  average (2 decimals), max and up to 10 functions at or above 15
  (highest first, each with path/name/line/endLine). A non-empty high
  list raises a warning and the text report gains a `Complexity:` line.
  Comments and strings are not masked, so the value is a review
  heuristic rather than an exact McCabe number.

### Tests

- 678 cases pass (LANG=en and LANG=zh); new coverage for branch counting,
  non-function exclusion, missing sources, threshold ordering, end-line
  truncation and status integration.

## [0.226.0] - 2026-11-28

### Added

- **Duplicate-code detection**: `repowiki-status` reads up to 150 indexed
  files with 8-way bounded concurrency (files over 400 lines are skipped
  and counted), normalizes whitespace per line and fingerprints every
  8-line window; windows shared by at least two files are merged into
  blocks (adjacent windows extend the block) and reported as
  `duplicates` with exact totals, up to 20 groups and 5 locations each.
- **Signal discipline**: blank-only windows are ignored, repetition
  inside a single file never counts, and a duplicate block is described
  as a review lead rather than a semantic clone verdict; a positive total
  also raises a warning and adds a `Duplicates:` line to the text report.

### Tests

- 672 cases pass (LANG=en and LANG=zh); new coverage for whitespace
  normalization, cross-file merging, single-file/short-block exclusion,
  blank windows, group caps, line caps and status integration.

## [0.225.0] - 2026-11-28

### Added

- **Architecture layers**: `repowiki-plan.json` accepts
  `layers: [{ name, paths, mayDependOn }]`. Indexed files are assigned to
  the layer with the longest matching path prefix, same-layer edges are
  always allowed, and every cross-layer import not listed in the source
  layer's `mayDependOn` is a violation. Files outside every declared
  layer are ignored instead of guessed.
- **Layer reporting**: `repowiki-status` returns a `layers` block with
  exact violation totals, bounded detail (50 entries, each carrying
  `from`/`fromLayer`/`to`/`toLayer`/`line`), checked-edge counts,
  per-layer file counts and unknown `mayDependOn` references; violating
  totals and unknown references also raise warnings and the text report
  gains a `Layers:` line.
- **Plan validation**: layer entries without a name, with duplicate
  names or without any path are dropped, paths are normalized (leading
  `./`, trailing slashes, backslashes) and `mayDependOn` keeps only
  non-empty strings.

### Tests

- 664 cases pass (LANG=en and LANG=zh); new coverage for layer
  normalization, longest-prefix ownership, allowed/same-layer edges,
  violation totals with bounded detail, unknown references, malformed
  edges and status integration (report, warnings and text rendering).

## [0.224.0] - 2026-11-28

### Added

- **Tcl indexing (37th language)**: `proc name {args} {…}` definitions
  (namespace-qualified `::Foo::bar` names carry `Foo` as `parent`),
  `namespace eval Foo {…}` namespaces and TclOO `oo::class create Foo {…}`
  classes, plus `method`/`constructor`/`destructor` inside a class body
  (methods with `parent`). Block ranges follow whole-line brace balance,
  so a proc's argument list and body are both accounted for.
- **Tcl masking**: whole-line `#` comments, `; #` trailing comments and
  double-quoted strings (backslash escaping) are masked; quoted braces
  never truncate a proc or class range.
- **Tcl `source` edges**: `source ./x.tcl` and `source scripts/x.tcl`
  resolve from the project root with a script-directory fallback and
  `.tcl` completion; dynamic `[file join …]` forms stay edge-free.

### Tests

- 656 cases pass (LANG=en and LANG=zh); new coverage for namespaces,
  procs, TclOO classes, methods/constructors, brace-balanced ranges,
  string masking, `source` paths and comment filtering.

## [0.223.0] - 2026-11-28

### Added

- **VB.NET indexing (36th language)**: `Namespace`/`Class`/`Module`/
  `Structure`/`Interface`/`Enum` declarations (type ranges balanced by
  `End <type>`), `Sub`/`Function`/`Property`/`Event` members with
  modifier stacks (`Partial`, `Shared`, `Async`, …), constructors as
  `Sub New`, and `Property` blocks spanning their `Get`/`Set` bodies.
  Interface and `MustOverride` declarations end at their own line;
  `Private`/`Friend`/`Protected` mark non-exported symbols.
- **VB.NET masking**: `'` line comments, `REM` comment lines and
  double-quoted strings (doubled-quote escaping) are masked before range
  matching.
- **VB.NET dependency edges**: `Imports` (including `Alias = …` forms)
  and `Inherits`/`Implements` resolve through dotted paths with
  namespace-suffix matching, so a project root namespace that is absent
  from the directory layout still resolves; external assemblies stay
  edge-free.

### Tests

- 653 cases pass (LANG=en and LANG=zh); new coverage for namespaces,
  classes, interfaces, enums, constructors, properties, events,
  visibility, comment masking and `Imports`/`Inherits` resolution.

## [0.222.0] - 2026-11-28

### Added

- **Nix indexing (35th language)**: attribute bindings in attribute sets
  and `let` blocks become symbols — `name = value;` and dotted paths
  (`packages.default = …`) are variables, `{`/`rec {` values are classes
  with brace-balanced ranges, and `x:`/`{ … }:` lambdas are functions;
  bindings inside a named attribute set carry its name as `parent`.
- **Nix masking**: `#` line comments, `/* … */` blocks, double-quoted
  strings (backslash escaping) and `''…''` indented strings (with `'''`,
  `''${` and `''\` escapes) are masked, so braces inside strings never
  break attribute-set ranges.
- **Nix dependency edges**: `import ./x.nix`, `callPackage ./pkg.nix` and
  `builtins.readFile|readDir|path ./x` resolve relative to the importing
  file, trying the literal path, a `.nix` suffix and a directory's
  `default.nix`; `<nixpkgs>` lookups and absolute paths stay edge-free.

### Tests

- 650 cases pass (LANG=en and LANG=zh); new coverage for attribute
  bindings, nested sets, dotted keys, lambdas, indented-string masking,
  and `import`/`callPackage`/`readFile` resolution including directory
  `default.nix` fallback.

## [0.221.0] - 2026-11-28

### Added

- **Object Pascal indexing (34th language)**: `.pas`/`.pp`/`.dpr`/`.dpk`/
  `.lpr` files produce `unit`/`program`/`library` and
  `type X = class/interface/record/object` declarations (the latter mapped
  to class/interface/type), `procedure`/`function`/`constructor`/
  `destructor` definitions (interface declarations end at their own line;
  implementations pair `begin`/`case`/`try`/`asm` with `end`) and
  `property` members. Methods declared inside a class carry its name as
  `parent`, and `TFoo.Bar` implementations inherit `TFoo`.
- **Object Pascal masking**: `//` line comments, `{ … }` (including
  `{$…}` directives) and `(* … *)` block comments plus single-quoted
  strings (doubled-quote escaping) are masked before range matching.
- **Object Pascal `uses` edges**: multi-line `uses` lists resolve through
  a case-insensitive unit-name map built from file names (Delphi requires
  unit and file names to match), while `Unit in 'path.pas'` entries
  resolve from the project root with a script-directory fallback and
  `.pas`/`.pp`/`.lpr` completion. External units stay edge-free.

### Tests

- 647 cases pass (LANG=en and LANG=zh); new coverage for units, classes,
  records, interfaces, properties, declaration vs implementation ranges,
  comment masking, `uses` lists with `in` paths and Pascal test-path
  detection (`*Test.pas`/`*.Tests.pas`).

## [0.220.0] - 2026-11-28

### Added

- **Perl indexing (33rd language)**: `.pl`/`.pm`/`.t` files produce
  `package Foo::Bar;` classes (statement form, governing subsequent
  declarations until the next package) and `package Foo { … }` block
  classes (restoring the outer package afterwards); `sub name` becomes a
  function, or a method with `parent` when inside a package, with
  `_`-prefixed subs marked non-exported by convention.
- **Perl masking**: `#` line comments (except `$#array`), `=pod … =cut`
  blocks, `<<EOF`/`<<'EOF'`/`<<"EOF"`/`<<~EOF` heredoc bodies and
  single/double-quoted strings are masked before range matching, so POD,
  heredoc text and quoted braces never register symbols or break ranges.
- **Perl dependency edges**: `use Foo::Bar` and `require Foo::Bar`
  convert `::` to a path and resolve under every `lib/` root plus the
  project root; `use parent 'Foo'`/`use base qw(Foo)` record parent
  modules; `require './x.pl'` and `require 'Foo/Bar.pm'` resolve from the
  project root with a script-directory fallback. Pragmas (`strict`,
  `warnings`, …) and version declarations are skipped, and external CPAN
  modules stay edge-free.

### Tests

- 644 cases pass (LANG=en and LANG=zh); new coverage for package
  scoping, block packages, sub visibility, POD/heredoc masking, pragma
  filtering, parent/base imports, `lib/` resolution and Perl `t/`/`*.t`
  test-path detection.

## [0.219.0] - 2026-11-28

### Added

- **Fortran indexing (32nd language)**: `.f`/`.for`/`.f77`/`.f90`/`.f95`/
  `.f03`/`.f08` (plus upper-case preprocessed variants) produce `module`
  and `program` units, `subroutine`/`function` definitions (type prefixes
  and `pure`/`recursive`/`elemental`/`module` modifiers included), derived
  types (`type [::] name`, `type, extends(…) :: name`) and named
  `interface` blocks. `end`/`end <unit>` close ranges, procedures inside a
  module carry `parent`, and `end do`/`end if`/`end select`/`end where`
  never close a unit.
- **Fortran masking**: `!` line comments and single/double-quoted strings
  (doubled-quote escaping) are masked, so quoted text and comments cannot
  register fake units.
- **Fortran `use` edges**: `use name`, `use :: name`, `use name, only: …`
  and `use, non_intrinsic :: name` resolve through a case-insensitive
  module-name map, so module names need not match file names;
  `use, intrinsic :: …` (standard library) and external modules stay
  edge-free.

### Tests

- 641 cases pass (LANG=en and LANG=zh); new coverage for units, type
  prefixes, derived types, interfaces, `end do`/`end if` handling, comment
  masking, intrinsic filtering and case-insensitive module resolution.

## [0.218.0] - 2026-11-28

### Added

- **PowerShell indexing (31st language)**: `.ps1`/`.psm1` files produce
  `function`/`filter`/`workflow`/`configuration` definitions (hyphenated
  `Verb-Noun` names, `global:`/`script:`/`local:`/`private:` scope
  prefixes; `private:` is non-exported) and top-level `class`/`enum`
  containers. First-level class members become `method` symbols with
  `parent` ownership (constructors included), `hidden` members are
  non-exported, and property declarations stay unindexed.
- **PowerShell masking**: `#` line comments, `<# … #>` block comments,
  single-quoted (`''` escaping) and double-quoted (backtick escaping)
  strings, and `@'…'@`/`@"…"@` here-strings are masked before range
  matching, so braces and fake declarations inside them never register.
- **PowerShell dependency edges**: `using module ./X.psm1`,
  `Import-Module ./X` and dot-sourcing (`. ./X.ps1`) resolve relative to
  the importing script, trying the literal path plus `.ps1`/`.psm1`/
  `.psd1` suffixes and the `Foo/Foo.psm1` module-directory form; bare
  module names (`Pester`) and paths escaping the project stay edge-free.

### Tests

- 638 cases pass (LANG=en and LANG=zh); new coverage for functions,
  filters, classes, methods, constructors, scope visibility, `hidden`
  members, comment/here-string masking and all three reference forms.

## [0.217.0] - 2026-11-28

### Added

- **Groovy indexing (30th language)**: `.groovy` files produce top-level
  `class`/`interface`/`trait`/`enum` containers and first-level methods
  (annotations and `public`/`private`/`static`/`final`/`abstract`/
  `synchronized` modifiers tolerated), plus Gradle/Jenkinsfile-style
  top-level `def` methods. `private`/`protected` members are marked
  non-exported; control-flow calls are never mistaken for methods.
- **Groovy imports**: `import a.b.C` resolves through dotted module paths
  shared with Java sources, so a Groovy file can import a Java class (and
  vice versa). `import static a.b.C.member` drops its trailing member so
  the edge lands on the defining file. `//` and `/* … */` comments plus
  single/double/triple-quoted strings (including interpolation text) are
  masked before either extraction, so braces and calls inside them never
  break ranges or register symbols.

### Tests

- 635 cases pass (LANG=en and LANG=zh); new coverage for classes,
  traits, methods, script functions, visibility, masking and both import
  forms, including a Groovy→Java dotted resolution case.

## [0.216.0] - 2026-11-28

### Added

- **Index scale/performance guard**: every test run indexes a synthetic
  300-file TypeScript repository and asserts `stats.files`, a symbol-count
  floor and `stats.edges`, plus a generous 5s ceiling. An extractor
  regression that silently drops symbols, loses import edges or
  accidentally introduces a quadratic path now fails CI immediately
  instead of surfacing later.

### Tests

- 632 cases pass (LANG=en and LANG=zh); the guard adds ~35ms locally and
  keeps the threshold far above real runtime to avoid flaky machines.

## [0.215.0] - 2026-11-28

### Added

- **Terraform/HCL indexing (29th language)**: `.tf` files produce
  `resource`/`data` blocks (`type.name`), `module`/`provider`/`terraform`
  blocks and `variable`/`output`/`locals`. Block labels are read from
  string content while ranges use the masked view, so braces inside
  strings never break balancing; nested blocks (`lifecycle`, `dynamic`,
  `required_providers`) stay unindexed. `source = "./modules/x"` resolves
  to that directory's `main.tf` (or its lexicographically first `.tf`),
  while registry/git sources stay edge-free. `.terraform.lock.hcl`
  supplies provider names and Terraform technology mappings (AWS, Google
  Cloud, Azure, Kubernetes, Helm…). Prompt fences and the panel language
  filter know `hcl`.

### Tests

- 631 cases pass (LANG=en and LANG=zh); new coverage pins block kinds and
  ranges, nested-block exclusion, module-source extraction/resolution,
  external exclusion and lock-file provider metadata.

## [0.214.0] - 2026-11-28

### Added

- **Clojure indexing (28th language)**: `.clj`/`.cljs`/`.cljc` files
  produce `ns` (class), `defn`/`defn-`/`defmacro`/`defmulti`/`defmethod`
  (functions), `def`/`defonce` (variables) and `defrecord`/`deftype`/
  `defprotocol`/`definterface` (classes). `^:private` and `defn-` mark
  non-exported forms; `;` comments and strings are masked, `(comment …)`
  forms are skipped whole, and every form's range follows bracket
  matching. `(:require …)`/`(:use …)` namespaces resolve through every
  `src/`/`test/` root with same-flavour extension preference
  (`.clj`/`.cljc`/`.cljs`); external namespaces stay edge-free.
  `deps.edn` `:deps` and `project.clj` `:dependencies` supply coordinates
  (version maps excluded from parsing), project name/version and Clojure
  technology mappings. Prompt fences and the panel language filter know
  `clojure`.

### Tests

- 627 cases pass (LANG=en and LANG=zh); new coverage pins form kinds and
  bracket ranges, `defn-`/`^:private` visibility, `(comment …)` skipping,
  require extraction, same-flavour resolution, external exclusion and
  deps.edn/project.clj metadata.

## [0.213.0] - 2026-11-28

### Added

- **Solidity indexing (27th language)**: `.sol` files produce
  `contract`/`library`/`interface` containers (including
  `abstract contract`), member `function`/`constructor`/`receive`/
  `fallback`/`modifier`/`event`/`error`/`struct`/`enum`/user-defined value
  types with `parent` ownership, and file-level functions/types.
  `private`/`internal` members are non-exported; comments and strings are
  masked; container and member ranges follow brace matching (declarations
  ending in `;` stay single-line). `import "./X.sol"` — also
  `import {A} from` and `import * as X from` — resolves relative to the
  importing file with a `.sol` fallback, while external paths stay
  edge-free. `foundry.toml` marks the Foundry toolchain. Prompt fences and
  the panel language filter know `solidity`.

### Tests

- 623 cases pass (LANG=en and LANG=zh); new coverage pins container and
  member kinds/ownership/ranges, `internal` visibility, comment shielding,
  import variants, relative resolution, external exclusion and foundry
  detection.

## [0.212.0] - 2026-11-28

### Added

- **OCaml nearest-module resolution**: `buildOcamlModules` now keeps every
  candidate per module name (`.ml` before `.mli`, then lexicographic), and
  `resolveOcamlSpecifier` picks the candidate sharing the deepest directory
  prefix with the importing file. Multi-library repos with same-named
  modules now resolve `open`/`include`/`module M = Foo` to the same
  library instead of a global lexicographic pick; external modules still
  return null.

### Tests

- 620 cases pass (LANG=en and LANG=zh); a fixture with `lib/a/foo.ml` and
  `lib/b/foo.ml` proves each importer links to its nearest module.

## [0.211.0] - 2026-11-28

### Added

- **Cross-language test paths**: the affected-test routing heuristic now
  recognises Erlang `*_SUITE.erl` (common_test) and `*_tests.erl` (eunit),
  R testthat `test-*.R` (both cases) and Julia `runtests.jl`, alongside the
  existing test directories, `*.test.*`/`*.spec.*`, `test_*`/`*_test.*`,
  `*_spec.rb` and JVM/C#/Swift naming. False positives (`suite.erl`,
  `api.R`, `core.jl`) stay non-test.

### Tests

- 619 cases pass (LANG=en and LANG=zh); the heuristic fixtures now cover
  the three new conventions and their near-miss negatives.

## [0.210.0] - 2026-11-28

### Added

- **Language-onboarding guard**: `test/docs-consistency.test.js` now walks
  every language in `SYMBOL_LANGUAGES` and fails when the prompt fence
  (`fenceLang`) or the panel `LANGUAGE_LABELS` entry is missing. Adding an
  extension to `src/schema.js` can no longer half-land silently. `fenceLang`
  is exported for the guard without changing prompt output.

### Tests

- 619 cases pass (LANG=en and LANG=zh); the new case covers all 28 symbol
  languages (26 languages plus Vue/Svelte SFC) against prompt fences and
  panel labels.

## [0.209.0] - 2026-11-28

### Added

- **Erlang indexing (26th language)**: `.erl`/`.hrl` files produce
  `-module`, `-record`, `-type`/`-opaque`, `-define` macros and top-level
  functions, including multi-clause bodies, `when` guards and multi-line
  signatures. `-export([f/1, …])` drives visibility (private by default;
  same-name arities merge into one symbol), while `%` comments, strings,
  quoted atoms and `$x` character literals are masked first.
  `-include("…")` resolves through the importing file's directory plus
  every `src/`/`include/` root, and `-include_lib("app/…")` also tries the
  path without its application prefix; external headers stay edge-free.
  `rebar.config` `{deps, …}` supplies dependency counts and rebar
  technology mappings. Prompt fences and the panel language filter know
  `erlang`.

### Tests

- 618 cases pass (LANG=en and LANG=zh); new coverage pins symbol kinds,
  multi-clause ranges, export visibility, comment/string shielding,
  include/include_lib extraction, rebar dependencies and an indexer
  fixture proving root resolution and app-prefix stripping.

## [0.208.0] - 2026-11-28

### Added

- **Haskell export-list visibility**: `module M (a, B(..), (<+>)) where`
  export lists now drive the `exported` flag. Top-level symbols missing
  from the list are non-exported (retrieval ranks exported symbols first
  and the unused-export audit skips them), `module X` re-exports are
  ignored, operator exports and multi-line lists are supported, and class
  methods inherit their class's visibility. Modules without an export list
  keep everything public. `INDEX_PARSER_VERSION` moves to 9 so existing
  indexes re-parse Haskell files.

### Tests

- 614 cases pass (LANG=en and LANG=zh); fixtures pin listed/unlisted
  top-level symbols, multi-line lists with operator and module re-exports,
  and the no-list public default.

## [0.207.0] - 2026-11-28

### Added

- **Bounded nested manifests**: nested `pubspec.yaml` reads are capped at
  30 (Dart/Flutter monorepos) and nested `dune-project` reads at 20
  (OCaml monorepos), matching the existing caps for mix/gleam/zig/
  composer/opam/cabal/cargo manifests. Selections stay deterministic
  (traversal order) and root manifests are never affected, so abnormal
  directory trees cannot force unbounded manifest reads.

### Tests

- 612 cases pass (LANG=en and LANG=zh); a fixture builds 35 Dart packages
  and 25 OCaml projects, counting manifest reads through an instrumented
  fs to prove both caps hold.

## [0.206.0] - 2026-11-28

### Added

- **Haskell `hs-source-dirs`**: cabal `hs-source-dirs:` declarations
  (comma lists plus indented continuation lines, per library/executable
  stanza) are parsed into the Haskell module search roots, joined with the
  conventional `src`/`app`/`lib`/`test` directories and the project root.
  Projects using custom layouts such as `source/` or `library/` now resolve
  `import` edges. Paths stay deterministic (depth, then lexicographic) and
  manifest-relative.

### Tests

- 611 cases pass (LANG=en and LANG=zh); a fixture pins a `source/` library
  directory and a multi-line `app` source directory declared in the cabal
  manifest, proving the cross-directory import edge.

## [0.205.0] - 2026-11-28

### Added

- **Rust workspace crate resolution**: nested `Cargo.toml` manifests (capped
  at 20) now map `[package] name` to crate roots, normalizing Cargo's `-`
  to Rust's `_`; `path` dependencies fill in members that do not declare a
  name. `use other_crate::module` resolves into that crate's `src/`
  submodule and falls back to its `lib.rs`/`main.rs` entry (or the crate
  root for root-level `lib.rs`), so cross-crate workspace imports form real
  dependency edges. External crates remain edge-free and the root
  `Cargo.toml` keeps driving cargo stack detection.

### Tests

- 610 cases pass (LANG=en and LANG=zh); a fixture pins `core-lib` →
  `core_lib` normalization, path-dependency registration, cross-crate
  submodule resolution and the entry-file fallback.

## [0.204.0] - 2026-11-28

### Added

- **Haskell class methods and multi-line signatures**: `class … where`
  bodies now register method signatures at the first member indentation
  with `parent` ownership (default method bodies and nested `where`
  bindings stay unindexed), and both top-level and class-level signatures
  may split the name and `::` across lines (`foo` on one line, `::` on the
  next). Method keys are scoped by class, so a class method and a
  top-level function with the same name no longer collapse into one
  symbol. `INDEX_PARSER_VERSION` moves to 8 so existing indexes re-parse
  Haskell files.

### Tests

- 609 cases pass (LANG=en and LANG=zh); a fixture pins class-method
  ownership, multi-line class and top-level signatures, and definition
  ranges.

## [0.203.0] - 2026-11-28

### Added

- **Haskell indexing (25th language)**: `.hs`/`.lhs` files produce
  `module` declarations (ranging to the file end), `data`/`newtype`
  (including `data family`), `type`/`type family`, `class`, `pattern`
  synonyms, top-level value signatures (`name ::`) and definitions —
  including infix operator definitions, which register the operator rather
  than the leading operand. Signatures and their bodies merge into one
  symbol spanning both. `--` comments, nested `{- … -}` blocks (pragmas
  included), strings and character literals are masked; indented
  `where`/`let` bodies stay unindexed. `import [qualified] [safe]
  ["pkg"] Module` resolves through GHC module paths under every
  `src/`/`app/`/`lib/`/`test/` root (`.hs` then `.lhs`); external packages
  stay edge-free. `*.cabal` manifests supply the package name, version and
  multi-line `build-depends` with Haskell technology mappings (nested
  manifests capped at 20). Prompt fences and the panel language filter
  know `haskell`.

### Tests

- 608 cases pass (LANG=en and LANG=zh); new coverage pins symbol kinds and
  ranges (module/file-end, data/newtype/type/class, signature+definition
  merge, infix operators, comment/string shielding), import variants
  (qualified, package, hiding), cabal metadata with multi-line
  `build-depends`, and an indexer fixture proving `src`/`app` root
  resolution and external-package exclusion.

## [0.202.0] - 2026-11-28

### Added

- **OCaml `and` continuations and raw strings**: `let rec f … and g …`
  now registers every mutually recursive function, and
  `type a = … and b = …` registers every continued type, reusing the
  primary definition's line numbers and ranges. `{|…|}` and `{id|…|id}`
  raw strings are masked across lines (open/close delimiters kept for
  range measurement), so embedded `(* … *)` or `let` text can no longer
  hide later declarations. Indentation is now judged by leading
  whitespace only, fixing top-level lines whose masked body ends in
  spaces. `INDEX_PARSER_VERSION` moves to 7 so existing indexes re-parse
  OCaml files.

### Tests

- 604 cases pass (LANG=en and LANG=zh); a fixture pins mutually recursive
  functions, continued types, single-line and multi-line raw strings,
  embedded comment markers and the following declaration's line number.

## [0.201.0] - 2026-11-28

### Added

- **OCaml indexing (24th language)**: `.ml`/`.mli` files produce top-level
  `let`/`let rec` (including `let%ppx`, attributes and operators excluded)
  functions, `type` containers and aliases (parameterised names resolve to
  the trailing identifier), `module`/`module type`, `class`/`class type`,
  `exception`, and `val`/`external` signatures. Nested `(* … *)` comments
  and strings are masked first; indented bodies stay unindexed, and
  `struct`/`sig`/`object` ranges end at their matching `end`. `open`,
  `include`, `open!` and `module M = Foo` resolve through a file-name
  module map (`.ml` wins over `.mli`, `Foo.Bar` maps to `foo.ml`); external
  libraries stay edge-free. `dune-project` supplies the project name and
  version, while `*.opam` supplies the version and `depends` entries with
  OCaml technology mappings (capped at 20 nested manifests). Prompt fences
  and the panel language filter know `ocaml`.

### Tests

- 603 cases pass (LANG=en and LANG=zh); new coverage pins symbol kinds and
  ranges (incl. `end`-balanced modules/classes and `_` privacy), comment/
  string shielding, `open`/`include`/alias extraction, dune/opam metadata,
  and an indexer fixture proving module-map resolution and `.ml` preference.

## [0.200.0] - 2026-11-28

### Added

- **Nim `type` block members**: a standalone `type` section — the dominant
  multi-definition style in Nim modules — now registers every indented
  `Name* = object`/`enum`/`ref object`/`tuple`/alias definition as its own
  class symbol. Each member gets an independent indentation range (fields
  and the next member bound it), the `*` suffix drives the export flag, and
  field lines (`name*: string`) plus enum-value lines (`red, green`) never
  leak as symbols. Previously the whole section was skipped after the
  `type` keyword, so common Nim domain types were invisible to symbol
  search. `INDEX_PARSER_VERSION` moves to 6 so existing indexes re-parse
  Nim files.

### Tests

- 598 cases pass (LANG=en and LANG=zh); a fixture pins exported and private
  `type`-block members, per-member ranges, field/enum-value exclusion and
  the following routine's line number.

## [0.199.0] - 2026-11-28

### Added

- **Nim indexing (23rd language)**: `.nim`/`.nims` files produce
  `proc`/`func`/`method`/`iterator`/`template`/`macro`/`converter`
  symbols, `type Name = …` containers, and top-level `const`/`let`/`var`.
  The `*` suffix marks module exports; indentation bodies are skipped so
  nested routines never surface, and multi-line signatures are resolved
  before the body range is measured. `#` comments, nested `#[ … ]#` block
  comments and strings (including triple-quoted) are masked first.
  `import`/`from … import`/`include`/`export` resolve through the importing
  file's directory, every `src/` root and the project root to
  `<module>.nim`/`.nims`; `std/` and external packages stay edge-free.
  `*.nimble` manifests supply the project name (file stem), version and
  deduplicated `requires` dependencies with Nim technology mappings. Prompt
  fences and the panel language filter know `nim`.

### Tests

- 597 cases pass (LANG=en and LANG=zh); new coverage pins every routine
  form, indentation ranges, multi-line signatures, `*` export, comment/
  block-comment/string shielding, nested-routine exclusion, import/from/
  include variants with relative paths, `.nimble` dependency filtering and
  an indexer fixture proving `src/`-root and `../` resolution.

## [0.198.0] - 2026-11-28

### Added

- **Julia macro-decorated declarations**: `@kwdef struct` /
  `Base.@kwdef mutable struct` are recognised as class symbols with correct
  block ranges (the macro prefix no longer hides the struct or breaks brace
  balancing), and `@enum Color red green` registers the enum type plus its
  values as non-exported variables. `INDEX_PARSER_VERSION` moves to 5 so
  existing indexes re-parse Julia files.

### Tests

- 593 cases pass (LANG=en and LANG=zh); a fixture pins macro-prefixed
  structs (including a module-qualified macro), enum type/values, export
  filtering and block ranges.

## [0.197.0] - 2026-11-28

### Added

- **R S4 declarations**: `setGeneric("name", …)` now registers a function
  symbol (exported through `NAMESPACE`), `setMethod("name", "Class", …)` /
  `setMethod("name", signature("Class"), …)` register methods with the
  signature class as `parent`, and `setRefClass("Name", …)` joins
  `setClass`/`R6Class` as a class symbol. Methods stay `exported: false`
  even when the generic is exported, matching R's export granularity.
  `INDEX_PARSER_VERSION` moves to 4 so existing indexes re-parse R files.

### Tests

- 592 cases pass (LANG=en and LANG=zh); new coverage pins generic/method
  kinds and parents (string and `signature()` signatures), `setRefClass`
  classes, NAMESPACE-driven export and method non-export.

## [0.196.0] - 2026-11-28

### Added

- **Julia indexing (22nd language)**: `.jl` files produce `module`/
  `baremodule`, `struct`/`mutable struct`, `abstract type`/`primitive
  type`, `function name(...)` (including `Type.method` as a method with
  `parent`), short-form `name(args) = expr`, `macro` and top-level `const`
  symbols. Function/struct/macro bodies are skipped so nested definitions
  never surface; `#` comments, nested `#= … =#` block comments, multi-line
  strings and triple-quoted strings are masked before block matching, and
  `a[end]`/`x.end` never close a block. Files containing a `module` use
  `export` (comma-separated, continuation lines) as the export evidence;
  module-less scripts keep every symbol visible. `include("path")` resolves
  relative to the importing file (`.jl` appended when omitted); dynamic
  arguments stay edge-free. `Project.toml` supplies package name, version
  and deduplicated `[deps]`/`[extras]` dependencies with Julia technology
  mappings. Prompt fences and the panel language filter know `julia`.

### Tests

- 590 cases pass (LANG=en and LANG=zh); new coverage pins every declaration
  form, block ranges, `Type.method` ownership, export filtering, comment/
  block-comment/triple-string shielding, nested-definition exclusion,
  `include` variants with dynamic arguments skipped, `Project.toml`
  dependency deduplication and an indexer fixture proving file-relative and
  `../` resolution.

## [0.195.0] - 2026-11-28

### Added

- **R6/S4 method symbols**: methods declared inside `R6Class(...)` /
  `setClass(...)` calls (`initialize = function(...)`, single-line
  expression bodies included) are now indexed as `method` symbols with the
  owning class as `parent` instead of being skipped. Method bodies stay out
  of the top-level scan, so local assignments are never misread as
  functions, and methods carry `exported: false` because they are reached
  through the class. Symbol search can finally find R6 methods by name.
  `INDEX_PARSER_VERSION` moves to 3 so existing indexes re-parse R files
  instead of reusing caches without method symbols.

### Tests

- 586 cases pass (LANG=en and LANG=zh); the R symbol fixture now pins
  method ownership, single-line method ranges, `exported: false` and the
  extended class range after adding a second method.

## [0.194.0] - 2026-11-28

### Added

- **R `NAMESPACE` exports**: the root manifest is now parsed so R package
  symbols carry manifest-backed `exported` flags instead of the `.`-prefix
  convention alone. `export(...)`, `exportClasses(...)`,
  `exportMethods(...)` and `S3method(generic, class[, method])` (exporting
  `generic.class`) are applied across every R file after manifest loading;
  `exportPattern(...)` cannot be expanded statically, so it falls back to
  the convention instead of marking every symbol unexported.

### Tests

- 586 cases pass (LANG=en and LANG=zh); the R indexer fixture now proves
  exported/unexported functions, `.`-private names, S3 methods, R6 classes
  and cross-file propagation, plus an `exportPattern` fallback fixture.

## [0.193.0] - 2026-11-28

### Added

- **Parser version visibility in status**: `repowiki-status` returns
  `index.parserVersion`, prints it in the `Index:` line and warns when the
  cached index was produced by a different extractor version. Users see
  that the next rebuild will re-parse every file (and why new language
  support may not be visible yet) before running it, instead of inferring
  it from a changed file count.

### Tests

- 585 cases pass (LANG=en and LANG=zh); a fixture with `parserVersion: 1`
  pins the structured field, the warning and the rendered `parser v1` text.

## [0.192.0] - 2026-11-28

### Added

- **R indexing (21st language)**: `.R`/`.r` files produce function symbols
  from `name <- function(...)` / `name = function(...)` (including `<<-`),
  with multi-line signatures, a `{` on the following line and single-line
  expression bodies, plus `setClass("Name", …)` / `R6Class("Name", …)`
  class symbols. Class-call interiors are skipped so R6 methods are not
  misread as top-level functions, nested functions stay out of the symbol
  table, `.`-prefixed names follow the R private convention, and comments
  and string contents are masked before matching. `source("path")` /
  `sys.source("path")` resolve relative to the file then the project root,
  trying `.R`/`.r`; dynamic arguments stay edge-free. `DESCRIPTION` (DCF)
  supplies package name, version and deduplicated dependencies from
  `Depends`/`Imports`/`Suggests`/`LinkingTo`, with `R` itself and version
  constraints stripped. `.bats` files join Shell indexing (Bats tests).
  Prompt fences and the panel language filter know `r`.

### Tests

- 584 cases pass (LANG=en and LANG=zh); new coverage pins function forms
  and ranges, single-line bodies, split `{`, private `.` names, R6 method
  exclusion, comment/string shielding, `source` variants with dynamic
  arguments skipped, DCF continuation lines and dependency deduplication,
  and an indexer fixture proving project-root/`../` resolution plus
  `DESCRIPTION` metadata.

## [0.191.0] - 2026-11-28

### Added

- **Shell indexing (20th language)**: `.sh`/`.bash`/`.zsh` files produce
  function symbols in all three declaration forms (`function foo`,
  `function foo()`, `foo() {`), including a `{` on the following line, and
  explicit public variables (`export`/`readonly`/`declare`/`typeset` with
  assignment). Plain assignments and `local` stay out so script temporaries
  do not flood the symbol table. `#` comments, quoted strings (multi-line
  included) and heredoc bodies are masked before brace matching; `${…}`
  parameter expansions are skipped so a single expansion cannot close a
  function block early. `source path` / `. path` resolve relative to the
  script directory first, then the project root, trying the literal path
  plus `.sh`/`.bash`; dynamic arguments (variables, command substitution,
  globs) stay edge-free. Prompt fences and the panel language filter know
  `shell`.

### Tests

- 580 cases pass (LANG=en and LANG=zh); new coverage pins the three
  function forms, split `{`, single-line bodies, explicit-variable
  filtering, comment/heredoc shielding, `source`/dot imports with dynamic
  arguments skipped, and an indexer fixture proving script-relative,
  project-root and `../` resolution.

## [0.190.0] - 2026-11-28

### Fixed

- **Stale parse caches across upgrades**: `INDEX_PARSER_VERSION` had stayed
  at 1 since v0.117, while the extractors gained 15+ languages and several
  parsing fixes (Zig public re-exports, Gleam multi-line imports, earlier
  Dart/PHP/Ruby/Swift/Scala corrections). An index built by an older
  version would reuse unchanged files' stale `symbols`/`imports` until
  their content changed, hiding new language support from existing
  projects. The version is now 2, so the first reindex after upgrade
  re-parses every file (`changed` = file count, `reused` = 0) and then
  resumes incremental reuse as usual.

### Tests

- 577 cases pass (LANG=en and LANG=zh); the incremental-cache fixture now
  uses an explicit previous `parserVersion`
  (`INDEX_PARSER_VERSION - 1`) instead of deleting the field, matching a
  real upgrade and pinning the re-parse-then-reuse behavior.

## [0.189.0] - 2026-11-28

### Added

- **Zig public re-exports**: `pub const x = @import("x.zig")` now registers
  `x` as an exported variable symbol, so module facades that forward
  submodules are discoverable by symbol search and symbol-level impact
  analysis. Private aliases (`const std = @import("std")`,
  `const Self = @This()`, `@cImport`) stay out of the symbol table as
  before, keeping per-file import noise at zero.

### Tests

- 577 cases pass (LANG=en and LANG=zh); the Zig symbol fixture now pins the
  re-export symbol (kind, export flag, line) alongside the private-alias
  exclusions.

## [0.188.0] - 2026-11-28

### Added

- **Zig monorepos**: nested `apps/*/build.zig.zon` manifests (capped at 20,
  root excluded) now contribute their direct `dependencies` keys to
  `dependencyCounts.zig`, while the root manifest remains the only source
  of project name and version. Dependency keys stay count-only — a zon key
  is a user-chosen alias, so no technology names are inferred from it.
  Nested manifests are selected in traversal order under the existing
  bounded read pipeline, keeping output deterministic.

### Tests

- 577 cases pass (LANG=en and LANG=zh); new coverage pins dependency
  accumulation across a nested `apps/tool/build.zig.zon`, root-only project
  metadata and the deliberate absence of technology mappings.

## [0.187.0] - 2026-11-28

### Added

- **Gleam monorepos and multi-line imports**: nested `apps/*/gleam.toml`
  manifests (capped at 20, root excluded) now merge their dependency
  counts and technologies into the stack while the root manifest stays the
  only source of project name/version. Multi-line unqualified imports
  (`import my_app/{\n  type User,\n  User as U,\n}`) are joined up to the
  closing brace (50-line cap) before parsing, so `imported` symbols are
  complete and symbol-level impact evidence no longer depends on
  formatting.

### Tests

- 576 cases pass (LANG=en and LANG=zh); new coverage pins the multi-line
  import join and a nested `apps/web/gleam.toml` fixture proving dependency
  accumulation, root-only project metadata and source-traceable subpackage
  technologies.

## [0.186.0] - 2026-11-28

### Changed

- **Structured wiki staleness reasons in status**: `repowiki-status` now
  returns `wiki.staleReasons` with the same values and order as
  `verify:wiki` (`cards`, `graph`, `memory`) and prints them in the `Wiki:`
  line. A page-level stale count of zero no longer hides graph- or
  memory-driven staleness, so JSON/CI consumers can route the right refresh
  instead of parsing warning prose; the warnings themselves are unchanged.

### Tests

- 574 cases pass (LANG=en and LANG=zh); the graph and accepted-memory
  status fixtures now pin the reason arrays and the rendered annotations.

## [0.185.0] - 2026-11-28

### Added

- **Gleam indexing (19th language)**: `.gleam` files produce `type` /
  `opaque type` / `external type` containers, `type Name = …` aliases
  (kind `type`), `fn` / `external fn` definitions with multi-line signatures
  and single-line bodies, and top-level `const` values; `pub` decides
  export. Comments (`//`, `////`) and string contents (including multi-line
  strings) are masked before brace matching, so braces inside text never
  shift ranges, and `let`/anonymous functions inside bodies stay out of the
  symbol table. `import package/module` (with `as` aliases and
  `.{type Foo, Foo as F}` unqualified imports) resolves through every
  `src/` or `test/` source root and the project root to `<module>.gleam`;
  external packages such as `gleam/io` stay edge-free. `gleam.toml`
  supplies the project name, version and distinct dependency names from
  `[dependencies]` / `[dev-dependencies]`, with framework technologies
  (Wisp, Lustre, Mist, gleam_http, …) keeping their manifest source. Prompt
  fences and the panel language filter know `gleam`.

### Tests

- 574 cases pass (LANG=en and LANG=zh); new coverage pins container and
  alias ranges, opaque/external forms, `external fn` as a single-line
  symbol, multi-line signatures, string/comment shielding, `let`
  exclusion, import aliases with deduplicated unqualified names,
  `gleam.toml` section scoping and an indexer fixture proving `src/`,
  `test/` and project-root resolution with `gleam/io` staying edge-free.

## [0.184.0] - 2026-11-28

### Changed

- **Structured untrusted-index counts in status**: `repowiki-status` now
  returns `index.untrusted` (`files`, `edges`) whenever a tampered index was
  sanitized, and prints the dropped counts inline in the `Index:` line. The
  existing warning stays, so text-only consumers lose nothing; JSON/CI
  consumers no longer have to parse warning prose to detect sanitized
  assets. `index.json` paths themselves are still never echoed.

### Tests

- 570 cases pass (LANG=en and LANG=zh); the untrusted-path status fixture
  now pins both the structured counts and the rendered line.

## [0.183.0] - 2026-11-28

### Added

- **Zig indexing (18th language)**: `.zig` files produce container types
  (`const Foo = struct/enum/union/opaque`, including `pub`, `extern`,
  `packed` and `union(enum)` forms), top-level `fn` / `extern fn` / `export
  fn` prototypes and bodies, named `test "…"` blocks, and top-level
  constants and variables. Container members carry their owning type as
  `parent` and are only read at the container's own nesting level, so
  function-local constants never become symbols. `@import` / `@cImport` /
  `@This` bindings are module aliases, not business symbols, and are
  skipped; `//`, `///`, `//!` comments and `\\` multiline-string lines are
  masked before block matching. `@import("x.zig")` resolves against the
  importing file's directory (normalized and clamped to the project root);
  package imports (`std`, `builtin`, `root`, build-injected module names)
  stay edge-free. `build.zig.zon` contributes the project name, version and
  direct `dependencies` keys (enum-literal and quoted names). Prompt fences
  and the panel language filter know `zig`.

### Tests

- 570 cases pass (LANG=en and LANG=zh); new coverage pins container/member
  ownership, single-line block ranges, `extern fn` prototypes, comment and
  multiline-string shielding, `@import` extraction with in-string decoys,
  `build.zig.zon` dependency counting and an indexer fixture proving
  same-directory, nested and `../`-relative resolution with `std`/`builtin`
  staying edge-free.

## [0.182.0] - 2026-11-28

### Added

- **Lua indexing (17th language)**: `.lua` files produce module-table
  variables (`local M = {}`), `function name` / `local function name`,
  `M.foo` / `M:foo` methods (normalized to a `foo` method with parent `M`) and
  `M.foo = function` assignments, with `function/if/for/while/do/repeat …
  end/until` block ranges that ignore `--` line comments, `--[[ ]]` block
  comments and `[[ ]]` long strings. `require("my.mod")` / `require 'mod'`
  resolve through every `lua/` directory (Neovim plugin layout) and the
  project root to `<mod>.lua` or `<mod>/init.lua`; external modules stay
  edge-free. Prompt fences and the panel language filter know `lua`.

### Tests

- 565 cases pass (LANG=en and LANG=zh); new coverage pins block ranges with
  nested `if`/`for` and long-string shielding, `M:method` normalization,
  commented-out requires, and an indexer fixture proving `lua/`-root,
  dotted-name and `init.lua` resolution with external `require("socket")`
  staying edge-free. The "unsupported language" fixtures moved to Fortran.

## [0.181.0] - 2026-11-28

### Performance

- **Bounded concurrent manifest reads**: configuration manifests
  (`package.json`, `tsconfig*`, `go.mod`, `CMakeLists.txt`, `composer.json`,
  `mix.exs`, …) are selected in traversal order with the existing per-kind
  caps, then read with up to 8 concurrent requests and assembled back in
  selection order. Remote `ctx.fs` backends stop paying one round trip per
  manifest, while the cap decisions, `manifestTexts` key order and every
  derived result stay identical to the serial version.

### Docs

- Corrected the compatibility notes (Hatch `packages` roots were reported as
  unsupported after v0.84.0) and documented Elixir's lightweight-parser
  boundaries (`do`/`end` ranges, dynamic module names, `defimpl`/
  `defprotocol` structure symbols).

### Tests

- 562 cases pass (LANG=en and LANG=zh); a delayed-read fixture with 12 nested
  `tsconfig.json` files proves manifest reads overlap (peak > 1, peak <= 8)
  and that files, edges and the stack object match a serial build.

## [0.180.0] - 2026-11-28

### Fixed

- **Deep Markdown headings render**: the panel renderer now understands
  `####` through `######` (previously only `#`–`###`), keeping the page-level
  h1 offset and clamping to `h6`, so model-written subsections no longer
  appear as literal `####` paragraphs; deep headings still get anchor ids
  and paragraph interruption rules follow the wider heading range.

### Accessibility

- Table header cells carry `scope="col"`, letting screen readers associate
  each data cell with its column.

### Tests

- 561 cases pass (LANG=en and LANG=zh); the client fixture card now contains a
  `####` subsection and the DOM test asserts the `h5` node, its anchor id and
  the table header `scope` attribute.

## [0.179.0] - 2026-11-28

### Added

- **Elixir `.exs` files are indexed**: test files (`test/**/*_test.exs`),
  scripts and `config/*.exs` now enter the symbol index, so `alias`/`use`
  references inside test files produce edges and `repowiki-impact` can route
  affected Elixir tests (`test/` paths and `*_test.exs` are already test
  heuristics). The root `mix.exs` stays a manifest rather than a source
  file, so no double counting.

### Tests

- 561 cases pass (LANG=en and LANG=zh); the Elixir fixture now includes
  `test/my_app/accounts_test.exs` (asserting its alias edge to the source
  module, the elixir file count of 8 and external `ExUnit.Case` staying
  edge-free), and the test-path heuristics pin Elixir test paths.

## [0.178.0] - 2026-11-28

### Added

- **Elixir umbrella dependency aggregation**: nested `apps/*/mix.exs`
  manifests (up to 20 per index) now contribute their Hex dependencies to
  `dependencyCounts.mix` and to technology detection, with each technology
  carrying the manifest it came from. The project name still comes from the
  root `mix.exs`, so an umbrella whose apps hold all the dependencies no
  longer reports `mix: 0` with no Phoenix/Ecto/Plug entries.

### Tests

- 561 cases pass (LANG=en and LANG=zh); the Elixir indexer fixture now
  includes two nested app manifests and asserts the merged mix count (5),
  Plug sourced from `apps/web/mix.exs`, Oban from `apps/api/mix.exs`, and
  the root-only project name.

## [0.177.0] - 2026-11-28

### Added

- **Elixir indexing (16th language)**: `.ex` files produce `defmodule`
  symbols (nested `defmodule Inner` records its full `Outer.Inner` name),
  `def`/`defp`, `defmacro(p)`, `defguard(p)` and `defdelegate` with
  do/end-aware ranges, `do:` one-liners, multi-line signatures and
  private visibility. `alias` / `import` / `require` / `use` resolve to the
  file that declares the module (grouped `alias MyApp.{A, B}` and `as:`
  aliases included), so Phoenix umbrella apps, nested modules and
  multi-module files get real dependency edges; external modules
  (`Logger`, `Ecto`, …) stay edge-free. `mix.exs` contributes the app name,
  the dependency count and Hex technology names (Phoenix, Ecto, Plug, Oban,
  …). Prompt fences and the panel language filter know `elixir`.

### Tests

- 561 cases pass (LANG=en and LANG=zh); new symbol coverage pins module /
  function / macro / guard / delegate extraction, nested full names,
  multi-line heads and `do:` one-liners; a dependency fixture covers grouped
  and renamed aliases; the indexer end-to-end fixture asserts alias/import
  edges with line numbers, umbrella layout, nested-module resolution,
  external-package exclusion and the `mix` stack counts.

## [0.176.0] - 2026-11-28

### Added

- **Graph-aware wiki freshness**: the wiki manifest now records a
  `graphDigest` over the indexed file set and dependency edges. Generation's
  incremental skip requires it to match, so a change that only affects
  resolution — a new `tsconfig` alias, composer PSR-4 mapping, `go.mod`
  module path, pubspec package, or a file added/removed without a card —
  re-synthesizes instead of leaving architecture pages silently stale.
  `verify:wiki` reports `wiki/stale-graph` with `staleReasons: ['graph']`,
  `repowiki-status` warns, and the panel folds graph mismatch into its
  existing "wiki is behind" notice (computed from the loaded `index.json`).
  Manifests without `graphDigest` keep the previous card/memory checks; the
  next generation writes the new field.

### Tests

- 558 cases pass (LANG=en and LANG=zh); new coverage pins the signature
  (order-independent, invalid entries ignored), proves a generate re-run is
  forced by an index-edge change with unchanged cards, the gate's graph stale
  reason/issue, the status warning, and the panel notice when only the graph
  digest differs.

## [0.175.0] - 2026-11-28

### Fixed

- **Chinese queries no longer match single characters**: both the BM25
  search (`tokenizeQuery`) and the panel search now keep only two-character
  bigrams for CJK runs of length two or more, while documents still index
  unigrams so one-character queries keep working. Previously a query like
  "无匹配" matched every card containing "无", burying the real result;
  single-character queries ("图") behave as before. Latin tokens are
  unchanged.

### Tests

- 552 cases pass (LANG=en and LANG=zh); new unit coverage pins the query
  tokenizer (bigrams only for multi-character runs, unigrams preserved for
  single-character runs, Latin untouched) and a BM25 fixture proves a
  document containing only "无" is no longer returned for "无匹配".

## [0.174.0] - 2026-11-28

### Added

- **GFM tables and nested lists in the panel renderer**: generated cards and
  wiki pages often contain Markdown tables or indented sub-lists, which the
  zero-dependency renderer previously flattened into paragraphs. Tables now
  render as `<table>` with header/body cells, column alignment from the
  delimiter row (`:--`, `:--:`, `--:`), inline formatting inside cells and
  `\|` escaping; lists build an indentation tree and render nested `ul`/`ol`
  inside their parent `<li>`, preserving ordered/unordered mixes at each
  level. No new dependency; links inside cells still go through the existing
  protocol allowlist.

### Tests

- 550 cases pass (LANG=en and LANG=zh); the client fixture card now carries a
  two-column table and a three-level list, and a new DOM test asserts the
  table node, centered header alignment, `li > ul` nesting and the
  ordered/unordered mix.

## [0.173.0] - 2026-11-28

### Performance

- **Bounded directory-listing prefetch**: while the depth-first walk is
  inside one directory, the indexer now starts `listDir` for the next siblings
  in traversal order (up to 8 in flight). Entries are still consumed in the
  same sorted DFS order and the budget is still charged in that order, so the
  result is identical to the serial walk — remote `ctx.fs` backends just stop
  paying one round trip per directory back to back. Prefetched promises carry
  a no-op catch so budget truncation or cancellation cannot surface as an
  unhandled rejection.

### Tests

- 549 cases pass (LANG=en and LANG=zh); a delayed `listDir` fixture proves
  sibling listings overlap (peak > 1, peak <= 8) while files and edges stay
  identical to a serial build.

## [0.172.0] - 2026-11-28

### Security

- **Snapshot manifests are validated as data, not trusted structure**:
  `repowiki-import` now refuses a manifest whose `schemaVersion` is not the
  current one (fields may have changed meaning), treats an explicit `count`
  that disagrees with `files.length` as corruption, and rejects manifests
  larger than 8 MiB before reading them into memory. Non-object JSON
  (arrays/scalars) is reported as corrupt instead of being silently treated as
  an empty manifest. Legacy manifests without `count` still verify normally,
  and `allowCorrupt` remains the explicit escape hatch.

### Tests

- 548 cases pass (LANG=en and LANG=zh); new coverage asserts unsupported
  schema versions, count mismatches (files are still checked for detail), the
  size limit, non-object manifests, and the export→tamper-schema→import
  end-to-end refusal that writes nothing.

## [0.171.0] - 2026-11-28

### Fixed

- **Reproducible index output**: `readIndex`-style consumers receive the same
  JSON regardless of the backend's directory listing order. `walk` now sorts
  every directory's entries by name (code-unit order, no ICU dependence), so
  the 5,000-file budget truncates at the same files on every machine, and the
  finished index sorts `files` by path and `edges` by source/line/target.
  Previously a backend that returned entries in a different order produced a
  different `index.json` (churn for a Git-shared asset) and could index a
  different subset of an over-budget repository.

### Tests

- 545 cases pass (LANG=en and LANG=zh); a new fixture builds the same project
  through a reversed `listDir` wrapper and asserts identical `files`, `edges`
  and `modules`, plus the path/line ordering itself.

## [0.170.0] - 2026-11-28

### Security

- **Index paths are treated as untrusted input**: `.dsh-repowiki/index.json`
  travels with Git, so a crafted commit could previously make
  `repowiki-context`, `repowiki-extract` or `repowiki-impact` read files
  outside the project (for example `../` or absolute paths) and feed them to
  the model. `readIndex` now normalizes every `files[].path`, drops entries
  that are absolute, empty or escape the project root, and drops edges that
  point at dropped files. Dropped counts and the first five offending paths
  are exposed as `untrusted`, which `repowiki-status` reports as a warning.
  Legitimate indexes are unaffected (no extra field), and `projectRelativePath`
  is shared with snapshot import so both entry points follow one rule.

### Tests

- 544 cases pass (LANG=en and LANG=zh); new coverage asserts the path helper
  (traversal, absolute, Windows drive, whitespace, non-strings), index
  sanitization (kept/normalized files, dangling-edge removal, `untrusted`
  counts and paths) and the status warning rendered in text.

## [0.169.0] - 2026-11-28

### Added

- **PHP PSR-4 autoload resolution**: root and nested `composer.json` files now
  feed `autoload` / `autoload-dev` `psr-4` mappings (string or array
  directories, empty-prefix fallback) into PHP `use` resolution. Namespace
  prefixes map to arbitrary directories instead of relying on path suffixes,
  so Symfony/Laravel-style layouts (`App\` → `src/`) get real dependency
  edges; the longest prefix wins and class-name matching stays
  case-insensitive. Absolute or escaping directories are ignored, and
  external packages still produce no edges. The Composer stack count keeps
  using only the root manifest.

### Changed

- **Dependency directories excluded by default**: `vendor/` (Composer, and
  Go's vendored third-party code) and `.dart_tool/` (Dart/Flutter generated
  package config and build cache) no longer enter the index, so installed
  dependencies cannot crowd out project files against the 5,000-file budget.

### Tests

- 540 cases pass (LANG=en and LANG=zh); the new PHP fixture asserts longest
  prefix, array directories, `autoload-dev`, empty-prefix fallback, nested
  package bases and the untouched Composer dependency count, while a second
  fixture proves `vendor/` and `.dart_tool/` are skipped.

## [0.168.0] - 2026-11-28

### Fixed

- **Import no longer copies unlisted files**: when the snapshot contains
  `_snapshot.json`, `repowiki-import` now copies only the relative paths the
  manifest lists. Text files added to the snapshot directory by hand — or
  injected by a third party after export — are skipped, counted in
  `snapshotUnlisted` and reported in `snapshotUnlistedPaths` (first 5, bounded),
  so a verified snapshot cannot smuggle extra Markdown/JSON into the asset
  directory. Snapshots without a manifest keep the legacy full-copy behaviour;
  manifest paths are normalized (backslashes, `./`) and absolute or escaping
  entries are discarded before the copy filter is built.

### Tests

- 538 cases pass (LANG=en and LANG=zh); new coverage asserts `copyTree`'s
  `only` filter (including an empty listing copying nothing), and the
  export→inject→import end-to-end path proving the unlisted file is neither
  copied nor silently dropped (count, path list and render line verified).

## [0.167.0] - 2026-11-27

### Added

- **Dart workspace `package:` imports**: pubspec names found anywhere in the
  repository now map `package:<name>/path.dart` to that package's
  `lib/path.dart` (root package or nested `packages/*`), so Flutter monorepos
  get dependency edges between local packages instead of treating every
  `package:` import as external. Same-name pubspecs prefer the shallowest
  directory, matching the JavaScript workspace rule. External packages and
  `dart:` imports still produce no edges.

### Tests

- 535 cases pass (LANG=en and LANG=zh); the Dart indexer fixture now imports
  its own package and a nested workspace package, asserting both edges, exact
  part/import line numbers and the combined pub dependency count.

## [0.166.0] - 2026-11-27

### Added

- **Dart indexing (15th language)**: `.dart` files now produce symbols for
  classes, mixins, enums, extensions (including extension types), typedefs,
  constructors (named constructors as `Type.name`), methods, getters/setters,
  top-level functions and variables. `_`-prefixed names are recorded as
  private. Relative `import`/`export`/`part` directives create local
  dependency edges (including bare same-directory `.dart` URIs and `show`
  symbols); `dart:`/`package:` remain external. `pubspec.yaml` contributes
  `projectName` and `pub` dependency counts, with Flutter/Provider/Riverpod/
  Bloc/Dio and other common packages mapped to display names. The panel's
  language filter shows `Dart`.

### Tests

- 535 cases pass (LANG=en and LANG=zh); new symbol, dependency and indexer
  cases cover constructors/getters/private members, relative `part`/`import`
  edges, external package exclusion and the pub tech stack.

## [0.165.0] - 2026-11-27

### Fixed

- **Large snapshots can be verified**: the snapshot verifier used to stop at
  500 files and mark the result unverified, so importing a snapshot from a
  repository with more than 500 cards/pages was refused by default. The cap
  is now 20,000 files, and verification reads with 8-way bounded concurrency
  instead of one file at a time, keeping remote-workspace imports practical.
  Results are still aggregated in manifest order for reproducible output.

### Tests

- 532 cases pass (LANG=en and LANG=zh); a delayed-filesystem wrapper asserts
  real concurrency with a peak of at most 8, and an explicit low limit
  asserts `capped`/`verified=false` semantics.

## [0.164.0] - 2026-11-27

### Fixed

- **Snapshot writes are verified**: `copyTree` now reads every copied file
  back and compares it to the source before counting it as exported. A
  backend that truncates or corrupts a write is recorded in `failed` and
  excluded from the snapshot manifest instead of producing a snapshot that
  only fails later during import.

### Tests

- 531 cases pass (LANG=en and LANG=zh); a truncating filesystem wrapper
  asserts one failed entry, one successful file and a manifest with only the
  successful file.

## [0.163.0] - 2026-11-27

### Added

- **Digest-verified snapshots**: `repowiki-export` now writes
  `_snapshot.json` at the snapshot root with every copied file and a
  sha256-16 content digest (plus a `partial` flag when the export was
  cancelled or had copy failures). `repowiki-import` verifies the manifest
  before copying: mismatched, missing, unreadable or unsafe paths and partial
  exports refuse the import by default, with `allowCorrupt=true` as an
  explicit override. Legacy snapshots without a manifest still import with a
  notice that integrity was not verified, and the manifest file itself is
  never copied into `.dsh-repowiki/`.

### Tests

- 530 cases pass (LANG=en and LANG=zh); transfer cases cover digest entries,
  manifest round-trips and tamper/missing detection, and the export/import
  tool case asserts a verified import, a refused tampered import and the
  `allowCorrupt` override.

## [0.162.0] - 2026-11-27

### Added

- **Character classes in ignore rules**: `.gitignore`/`.repowikiignore`
  patterns now support `[abc]`, `[a-z]` and `[!a-z]`/`[^a-z]`, so common
  rules such as `*.py[cod]` and `file[0-9].txt` work. Invalid ranges and
  unclosed classes fall back to literal matching instead of throwing, and a
  class containing `/` is treated literally so it cannot cross path segments.

### Tests

- 527 cases pass (LANG=en and LANG=zh); a new case covers positive/negative
  classes, directory rules and malformed-range fallbacks.

## [0.161.0] - 2026-11-27

### Added

- **Nested `.gitignore` / `.repowikiignore`**: the indexer now reads ignore
  files in subdirectories as it walks. Each file's patterns are scoped to its
  own directory (anchored patterns and `generated/` style rules stay inside
  that subtree), and deeper files take precedence, so `!keep.skip.ts` in a
  package can re-include a file ignored by the repository root. Root-only
  rule behavior is unchanged; unreadable nested rule files surface as index
  warnings.

### Tests

- 526 cases pass (LANG=en and LANG=zh); new cases cover directory-scoped
  matching, negation precedence and a real nested `buildIndex` fixture.

## [0.160.0] - 2026-11-27

### Added

- **`repowiki-cards offset` pagination**: symbol-file and docs/BM25 results
  now accept `offset` alongside `limit`, with `total` always reporting the
  full match count and `truncated` meaning "more results remain after this
  page". Text output shows the exact `start–end` range instead of always
  claiming "the first N". Large repositories can now page through results
  instead of only truncating at the limit.

### Tests

- 524 cases pass (LANG=en and LANG=zh); primitive tests cover middle/last
  pages for both symbol search and BM25, and the cards tool case asserts the
  returned `offset`, page boundaries and rendered range.

## [0.159.0] - 2026-11-27

### Fixed

- **Compatibility matrix drift**: `docs/compatibility.md` still declared index
  schema v5 and wiki manifest v2 long after the code moved to v6/v3. The table
  now documents the current formats: line counts, edge lines, skipped-file
  stats, manifest `inputDigest`/`memoryDigest`, `citationDigests`,
  `citationMisses`, `failed`/`failedTotal`, plan fields and legacy-read
  behavior. The runbook no longer claims old indexes upgrade to v3.
- Current descriptions in both READMEs now refer to schema v6 edges instead of
  v5 (historical roadmap entries still say v5, which is when lines were added).

### Added

- `KNOWLEDGE_INDEX_SCHEMA_VERSION` and `WIKI_MANIFEST_SCHEMA_VERSION` constants
  in `src/schema.js`; extraction and generation write them instead of inline
  literals.
- A docs-consistency test binds every asset version in the compatibility
  matrix to those constants, so a future bump cannot leave the matrix stale.

### Tests

- 523 cases pass (LANG=en and LANG=zh); the new guard fails if the matrix and
  code constants diverge.

## [0.158.0] - 2026-11-27

### Fixed

- **False invalid-path counts in `repowiki-status`**: `listWikiPages` returns
  paths relative to the project root (`.dsh-repowiki/wiki/...`) while manifest
  paths are relative to the asset root (`wiki/...`). The comparison treated
  every normal page as a path mismatch, so healthy wikis reported
  `wiki.invalid = N`. The asset prefix is now stripped before comparing.

### Added

- **Health score counts failed pages and invalid paths**: the wiki component
  now includes pages that failed to write during the last generation in its
  denominator (40-point damage weight, same as missing pages, with a 60-point
  floor) and deducts 5 points per invalid page path (capped at 20). Invalid
  pages already counted as missing are excluded by the caller to avoid
  double-penalizing. Issues name both classes explicitly.

### Tests

- 522 cases pass (LANG=en and LANG=zh); health cases cover failed and invalid
  penalties, and the complete status fixture now asserts `wiki.invalid = 0`
  for a normal generated wiki.

## [0.157.0] - 2026-11-27

### Added

- **Status duplicate counts**: `repowiki-status` now reports
  `wiki.duplicate`, `wiki.duplicateSlugs` and `wiki.duplicatePaths` for page
  files sharing a slug and for manifests that repeat a slug or path. The text
  report adds `duplicate N` to the `Wiki:` line, matching the gate.
- **Panel duplicate notice**: the Wiki tab derives the same duplicate counts
  from the loaded page list and manifest (no extra reads) and shows a
  `role=status` notice with the offending slugs/paths.

### Tests

- 521 cases pass (LANG=en and LANG=zh); status and panel cases cover a
  duplicated manifest page and a second file claiming an existing slug.

## [0.156.0] - 2026-11-27

### Added

- **Duplicate page detection in `verify:wiki`**: a locale now fails with
  `wiki/duplicate-page-slug` when two page files declare the same slug.
  Without this check the slug map silently shadowed one page, so the hidden
  file was neither shown nor reported as orphaned.
- **Duplicate manifest entries**: a manifest that repeats a page slug or path
  fails with `manifest/duplicate-pages`, catching merge/copy corruption
  before it produces ambiguous page resolution.

### Tests

- 519 cases pass (LANG=en and LANG=zh); a new gate case covers both a second
  file claiming an existing slug and a manifest with two identical pages.

## [0.155.0] - 2026-11-27

### Fixed

- **Relative link resolution in `verify:wiki`**: links are now resolved from
  the page's real location under `.dsh-repowiki/wiki/<locale>/` against the
  project root. A wiki page linking to `../../../src/indexer.js` (a normal
  project file) is valid; only targets that escape the project root are
  reported as `wiki/unsafe-link`. Previously every `..` escape of the asset
  directory was rejected, so legitimate project links produced false errors.

### Added

- `verify:wiki` now checks **all** relative Markdown links, not just `.md`
  links: source files, docs and directories must exist, and line fragments
  such as `src/a.ts#L1-L2` are stripped before probing. Broken targets report
  `wiki/broken-link` with a project-root-relative path.

### Tests

- 518 cases pass (LANG=en and LANG=zh); a new gate case links to
  `src/a.ts`, `docs/guide.md` and the root `README.md` and asserts a pass,
  then removes the source target and asserts the broken-link failure.

## [0.154.0] - 2026-11-27

### Docs

- README (English and Chinese) now includes a problem-code reference table for
  `verify:wiki --json`: code, default severity, `--strict`/`--require`
  escalation, and meaning. This makes CI aggregation/suppression practical
  without reading the script source. Also removed a duplicated gate command
  line in the English quick-start block.

## [0.153.0] - 2026-11-27

### Added

- **Panel invalid-path notice**: the Wiki tab now flags manifest pages whose
  path escapes `wiki/<locale>/`, contains `..`/is absolute, is not `.md`, or
  does not match the loaded file. Invalid paths are excluded from the panel's
  missing-page count, so a bad path is reported once rather than twice.

### Tests

- 517 cases pass (LANG=en and LANG=zh); a panel case mounts a manifest path
  of `../secret.md` and asserts the invalid notice while the missing notice
  stays hidden.

## [0.152.0] - 2026-11-27

### Added

- **Status invalid-path count**: `repowiki-status` now reports
  `wiki.invalid`/`wiki.invalidPages` for manifest pages whose path escapes
  `wiki/<locale>/`, contains `..`/is absolute, is not `.md`, or does not
  match the file on disk. This mirrors the gate's path checks without reading
  page bodies, so the diagnostic stays cheap.

### Tests

- 516 cases pass (LANG=en and LANG=zh); a status case rewrites a manifest
  path to `../secret.md` and asserts the count, slug list and text.

## [0.151.0] - 2026-11-27

### Changed

- **Bounded reads in the gate**: `verify:wiki` now reads cards, accepted
  memory and wiki page files through an 8-way bounded concurrency helper
  (`mapLimit`), keeping result order and duplicate-slug semantics. Large
  repositories no longer pay serial file reads on every CI run; the
  link/existence probes remain capped and sequential.

### Tests

- 515 cases pass (LANG=en and LANG=zh); a new case reads two valid cards plus
  one malformed card concurrently and asserts the digest still matches.

## [0.150.0] - 2026-11-27

### Added

- **Missing-page health penalty**: `assessHealth` now accepts
  `wiki.missing`, counts missing pages in the wiki denominator and deducts
  up to 40 points from the wiki component (`40 * missing / total`). Status
  passes its `wiki.missing` through, the component detail includes
  `N missing`, and the top issues prefer the missing-page message over the
  stale-page one. A full loss of pages scores 60 instead of collapsing to 0,
  keeping the component interpretable.

### Tests

- 514 cases pass (LANG=en and LANG=zh); a health case covers one/five and
  zero/five missing pages, and the status missing-page case now asserts the
  wiki component score and issue text.

## [0.149.0] - 2026-11-27

### Added

- **Panel stale-memory notice**: the Wiki tab now also recomputes the accepted
  memory `memoryDigest` (same `slug:body` ordering as generate, body stripped
  of its heading) and warns when it differs from the manifest. Together with
  the card digest this makes the panel's staleness view match `verify:wiki`.
  Missing Web Crypto still degrades to silence.

### Tests

- 513 cases pass (LANG=en and LANG=zh); a panel case mounts a manifest with a
  wrong `memoryDigest` and asserts the memory-stale notice.

## [0.148.0] - 2026-11-27

### Added

- **Panel stale-cards notice**: the Wiki tab now recomputes the card
  `inputDigest` in the browser (Web Crypto SHA-256, same `path:sourceDigest`
  ordering as generate) and warns when it differs from the manifest, i.e. the
  wiki fell behind after cards changed. If Web Crypto is unavailable the check
  degrades to silence instead of showing a false warning.

### Tests

- 512 cases pass (LANG=en and LANG=zh); a panel case mounts a manifest with a
  deliberately wrong digest and asserts the stale notice.

## [0.147.0] - 2026-11-27

### Added

- **Status missing-page count**: `repowiki-status` now reports `wiki.missing`
  and `wiki.missingPages` (up to 10 slugs) for manifest pages whose file is
  gone, using the same slug comparison as `verify:wiki`, and prints
  `missing N` in its `Wiki:` line. This closes the last gap between the gate,
  the panel and the diagnostic tool.

### Tests

- 511 cases pass (LANG=en and LANG=zh); a new status case deletes a generated
  module page and asserts the missing count, slug list and text.

## [0.146.0] - 2026-11-27

### Added

- **Wiki structure and link integrity**: `verify:wiki` now validates manifest
  page paths (must stay under `wiki/<locale>/`, no `..`/absolute paths, must
  be `.md`) and that a page's recorded path matches its actual file. It also
  extracts relative `.md` links from page bodies (ignoring code fences, inline
  code, images, external URLs and pure anchors), fails on links that escape
  the project root (`wiki/unsafe-link`) or point to missing files
  (`wiki/broken-link`), and caps existence probes at 200 (strict mode fails
  when the cap is hit). New problem codes: `wiki/invalid-page-path`,
  `wiki/page-path-mismatch`, `wiki/unsafe-link`, `wiki/broken-link`,
  `wiki/link-probe-capped`.

### Tests

- 510 cases pass (LANG=en and LANG=zh); new cases cover a dead internal link,
  an escaping link, and invalid/mismatched manifest page paths.

## [0.145.0] - 2026-11-27

### Added

- **Index-version gate**: `verify:wiki` warns when `index.json` predates
  schema v6 (no line counts) and fails under `--strict`, because range checks
  would otherwise be silently partial. Unverifiable `#Lx-Ly` ranges
  (`ranges.unchecked`) now also warn by default and fail under `--strict`
  (`citation/range-unchecked`).
- **CI fixture job**: `.github/workflows/tests.yml` gains a `verify-wiki` job
  that builds a fresh fixture, asserts the strict gate passes, then changes a
  card digest and asserts the gate exits 1. This exercises the documented
  `--strict --require` recipe on every push.

### Tests

- 508 cases pass (LANG=en and LANG=zh); a new case covers the v5 index warning
  plus the strict failures for the outdated index and unverified ranges.

## [0.144.0] - 2026-11-27

### Added

- **Panel wiki diagnostics**: the Wiki tab now surfaces manifest-level
  problems without leaving the GUI: pages recorded as failed by the last
  generation (`failedTotal`, with up to five slugs in the tooltip) and
  manifest pages missing from disk. Both notices use `role=status`, appear
  above the citation summaries, and are also shown when the page list is
  empty (the state where they matter most). Data comes only from the manifest
  and the already-loaded directory listing — no source reads.

### Tests

- 507 cases pass (LANG=en and LANG=zh); a new panel case mounts a manifest
  with a failed page and a missing page and asserts both notices and their
  accessible titles.

## [0.143.0] - 2026-11-27

### Added

- **Persisted generation failures**: `repowiki-generate` now records failed
  page writes in the manifest (`failed` up to 10 entries, `failedTotal` for
  the full count). Previously a partially failed run still advanced the input
  digests, so the next gate could treat an incomplete wiki as fresh.
- `verify:wiki` reports these as `wiki/generation-failed` (warning by default,
  failure under `--strict`) and exposes `failedPages` per locale.
- `repowiki-status` adds `wiki.failed`/`wiki.failedPages` and prints the count
  in its `Wiki:` line.

### Tests

- 506 cases pass (LANG=en and LANG=zh); new cases cover a manifest with failed
  pages through the gate (lenient/strict) and through status text/structure,
  plus the empty `failed`/`failedTotal` fields on a clean generation.

## [0.142.0] - 2026-11-27

### Added

- **Structured problems**: `verify:wiki --json` now emits
  `problems[{code, severity, message, locale?}]` alongside the human-readable
  issues/warnings. Codes are stable (`citation/missing`, `citation/range`,
  `citation/drift`, `wiki/stale-cards`, `wiki/stale-memory`,
  `wiki/missing-pages`, `manifest/empty`, `assets/missing`, …) so CI can
  aggregate or suppress without parsing English text.
- **Empty-manifest semantics**: a manifest that lists no pages warns by
  default, fails under `--strict`, and fails under `--require` (generate never
  short-circuits an empty manifest, so passing it hides a failed generation).
- `--strict` now also fails when citation existence probing hit the 200-path
  cap (`citation/probe-capped`), matching its unverifiable-input semantics.

### Tests

- 504 cases pass (LANG=en and LANG=zh); new coverage for the empty-manifest
  matrix and problem codes across broken/stale/page-integrity cases.

## [0.141.0] - 2026-11-27

### Added

- **Page integrity gate**: `verify:wiki` now enumerates wiki page files
  (frontmatter slug, three-level nesting like `listWikiPages`). A manifest
  slug without a file fails with
  `N page(s) in the manifest have no file on disk`, while page files not in
  the manifest only warn. `missingPages`/`orphanedPages` are included in the
  JSON report, closing another generate/verify gap.

### Tests

- 503 cases pass (LANG=en and LANG=zh); a new case deletes a manifest page,
  adds an orphan page, and asserts the failure, the warning, and both lists.

## [0.140.0] - 2026-11-27

### Added

- **Memory-aware stale gate**: `verify:wiki` now also recomputes the accepted
  memory `memoryDigest` (same `slug:body` ordering as `repowiki-generate`) and
  fails when accepted memory changed after generation. `staleReasons` reports
  `cards`/`memory`, and the text report prints `(stale: cards, memory)`.
- **`--require`**: fails when no wiki manifest exists, so a CI gate cannot pass
  silently against a wrong root or a skipped generation step.

### Changed

- `--strict` now also fails on manifests without `inputDigest`/`memoryDigest`
  (unverifiable staleness), matching its "unverifiable digests fail" semantics.

### Tests

- 502 cases pass (LANG=en and LANG=zh); new cases cover accepted-memory drift,
  pending/rejected memory being ignored, and `--require` failing an empty root
  through both the API and the CLI exit code.

## [0.139.0] - 2026-11-27

### Added

- **Stale-wiki gate**: `verify:wiki` now recomputes the card `inputDigest`
  (same `path:sourceDigest` ordering as `repowiki-generate`) and compares it
  with the manifest. A mismatch fails by default with
  `wiki is stale: cards changed since generation (run repowiki-generate)`,
  even when every citation path is still valid. Legacy manifests without
  `inputDigest` warn and skip the check instead of failing.

### Tests

- 500 cases pass (LANG=en and LANG=zh); a new case writes a card, verifies a
  matching manifest, changes the card digest and asserts the stale failure
  plus the `(stale)` report marker.

## [0.138.0] - 2026-11-27

### Added

- **"Only untracked" wiki filter**: when any page has citations without a
  content digest, the Wiki tab shows a toggle with the affected page count.
  It composes with search, marks itself with `aria-pressed`, and hides pages
  whose citations are fully tracked.

### Fixed

- **Search/filter empty state**: when entries exist but the current query or
  filter matches none, the Wiki tab now says "no matching pages" instead of
  the "no wiki pages generated yet" message.

### Tests

- 499 cases pass (LANG=en and LANG=zh); the panel suite drives the toggle,
  asserts filtered/unfiltered titles and `aria-pressed`, and keeps the legacy
  no-digest case green.

## [0.137.0] - 2026-11-27

### Added

- **`verify:wiki` CI gate**: `npm run verify:wiki` (or
  `node scripts/verify-wiki.mjs`) validates every wiki manifest: missing
  citation paths (index plus bounded filesystem probes), out-of-range line
  ranges (index v6), content drift (manifest v3) and digest coverage.
  `--root`, repeatable `--locale`, `--json` and `--strict` are supported;
  broken paths, out-of-range ranges and drift fail by default, while
  untracked/unverifiable citations warn unless `--strict`. No wiki assets
  exits 0; an explicitly requested missing locale fails. Exit codes: 0 pass,
  1 verification failed, 2 usage/read error.

### Fixed

- **Duplicate range counts**: page-level `sources` are the union of section
  sources; the server-side `findCitationRangeIssues` counted both, doubling
  `total` / `unchecked` and the health penalty. It now deduplicates per page,
  matching the panel and coverage accounting.

### Tests

- 498 cases pass (LANG=en and LANG=zh); the new suite covers clean/strict
  manifests, broken/range/drift failures, untracked citations, missing
  locales, argument parsing, `main` output and CLI exit codes, plus a
  regression for overlapping page/section range counts.

## [0.136.0] - 2026-11-27

### Added

- **Page-level coverage details**: `repowiki-status` now reports
  `citationCoveragePages` — up to ten pages with untracked citations, most
  affected first, each with `total` / `tracked` / `untracked` and the reason
  breakdown. The `Citation digests` line appends an example page, so callers
  know which page to regenerate. `citationCoveragePages` is a shared pure
  helper built on the same per-page counting as the aggregate.
- **Coverage issue without penalty**: health issues now list
  `N citation(s) have no content digest`; the score is unchanged because an
  untracked citation is unknown, not proven bad.

### Tests

- 490 cases pass (LANG=en and LANG=zh); new coverage for page ordering,
  bounding and truncation, the status detail/render path, and the
  no-penalty health issue.

## [0.135.0] - 2026-11-27

### Changed

- **Bounded concurrent drift reads**: `checkCitationDrift` now prefetches
  unique cited files with bounded concurrency (default 8, hard cap 16,
  override via `concurrency`) instead of reading them one by one, then
  compares in manifest order. Results, caps and `unchecked` accounting stay
  identical; large wikis see lower status latency without changing output.

### Tests

- 489 cases pass (LANG=en and LANG=zh); new tests assert the concurrency cap
  (3 active reads, 1 with `concurrency: 1`) while all digests still verify.

## [0.134.0] - 2026-11-27

### Added

- **Panel untracked reasons**: the Wiki tab now reads `citationMisses` from the
  manifest and includes a localized reason breakdown (`unreadable`, invalid
  `range`, read `cap`, `unknown`) in the per-page `◌ N` badge tooltip and the
  aggregate coverage summary, without reading source files. Legacy manifests
  keep the single no-digest line.

### Tests

- 487 cases pass (LANG=en and LANG=zh); the panel fixture now carries
  `citationMisses` for the out-of-range citation and asserts the badge title
  and reason-aware accessible label.

## [0.133.0] - 2026-11-27

### Added

- **Untracked citation reasons**: generation now records `citationMisses`
  (source → reason) in each manifest page for citations without a digest, and
  `citationCoverage.reasons` reports `unreadable`, `range` (invalid, reversed
  or out-of-bounds line range), `cap` (generation read cap) and `unknown`
  (legacy manifests without reason data). Reasons appear in generation
  hints/renders and the status `Citation digests` line. Counting is per page,
  consistent with coverage; legacy manifests fall back to `unknown` instead of
  guessing.

### Tests

- 487 cases pass (LANG=en and LANG=zh); new coverage for reason buckets, an
  out-of-range citation classified as `range`, an unreadable source as
  `unreadable`, and legacy manifests as `unknown`.

## [0.132.0] - 2026-11-27

### Added

- **Panel citation digest coverage**: the Wiki tab now derives per-page and
  aggregate digest coverage from the manifest without reading source files.
  Pages with citations but no digest show a muted `◌ N` badge (with an
  accessible title), the list header shows `tracked/total` when coverage is
  incomplete, and legacy manifests without any digests show one
  `manifest has no digests` line instead of a badge on every page.

### Fixed

- **Double-counted panel citation issues**: page-level `sources` are the union
  of section sources, so counting both doubled the out-of-range and unchecked
  totals. Issue counts are now deduplicated per page, matching status/generate.

### Tests

- 486 cases pass (LANG=en and LANG=zh); the panel fixture manifest is now v3
  with 4/5 digests, asserting both the `◌ 1` badge and the coverage summary,
  plus a legacy v2 case that shows the no-digest line without per-page badges.

## [0.131.0] - 2026-11-27

### Added

- **Citation digest coverage**: `repowiki-generate` and `repowiki-status` now
  report `citationCoverage` (`total` / `tracked` / `untracked` /
  `hasDigests`) derived from the manifest, so citations whose source could
  not be read at generation time (or were beyond the read cap) stay visible
  instead of being silently treated as verified. Generation renders an
  untracked-citation note and its fresh-skip hint distinguishes tracked
  verification from untracked citations and legacy manifests without
  digests. `summarizeCitationCoverage` is a shared pure helper; status
  renders a `Citation digests` line only when coverage is incomplete or the
  manifest predates v3.

### Tests

- 485 cases pass (LANG=en and LANG=zh); new coverage for the helper
  (per-page dedupe, empty pages, empty digest values, legacy manifests),
  generation (full coverage on a fresh skip, untracked after a deleted
  source, legacy wording) and status (incomplete coverage line).

## [0.130.0] - 2026-11-27

### Added

- **Citation-aware health score**: `repowiki-status` now feeds citation
  integrity into the weighted health score. Missing citation paths cost 10
  points each (capped at 40); out-of-range citation lines and content drift
  cost 5 each (capped at 20 each) against the wiki component, and the cap
  keeps that component at 20 or above. Citation defects appear in the top
  issues, and the wiki component detail names the issue count. `unchecked`
  citations are reported but not penalized, because they are unverified
  rather than known-bad.

### Tests

- 483 cases pass (LANG=en and LANG=zh); new tests cover penalty arithmetic,
  the component cap and a status integration with both a missing citation
  path and a drifted digest.

## [0.129.0] - 2026-11-27

### Added

- **Drift-aware incremental generation**: `repowiki-generate` now re-checks
  the citation digests recorded in the wiki manifest before honouring the
  fresh skip. Cards and accepted memory can stay unchanged while cited code
  moves; any changed citation (`citationDrift > 0`) or any citation that
  cannot be verified (unreadable file, invalid range, over the 500-entry
  comparison cap or the 200-file read cap) disables the skip and triggers
  re-synthesis with a hint stating why. A clean check returns
  `citationDrift: 0` next to `skippedFresh`; legacy manifests without digests
  keep the previous behaviour.
- **Shared drift checker**: status and generate now share
  `src/citation-drift.js` (same caps, path rejection and per-file read
  cache). Entries beyond the comparison cap are counted as `unchecked`
  instead of being ignored, so a truncated check can never pass as fresh.

### Tests

- 481 cases pass (LANG=en and LANG=zh); new coverage for the shared checker
  (match, mismatch, unreadable file, unsafe paths, read cap, entry cap) and
  for generate (unchanged citations keep the skip, changed citations
  re-synthesize, unverifiable citations re-synthesize conservatively).

## [0.128.0] - 2026-11-27

### Added

- **Citation content drift**: the wiki manifest is now schema v3 and records
  a sha256-12 content digest per citation (`citationDigests`), computed at
  generation time from the cited line range (whole file when no range is
  given). Cited paths are sanitized with the same whitelist used for page
  sources and read outside the write lock, capped at 200 files per run.
  `repowiki-status` recomputes the digests (100-file read cap), reports
  changed citations in `citationDrift` with bounded page details and a
  warning, and states `(none; N verified)` when everything matches. Manifests
  without digests (v1/v2) produce no drift claim; unreadable files, invalid
  ranges and over-cap entries are counted as `unchecked`, never as changed.
- **Shared digest helper**: `src/citation-digest.js` defines line slicing
  aligned with `countSourceLines` (empty file = 0 lines, trailing newline
  does not add a line).

### Tests

- 474 cases pass (LANG=en and LANG=zh); the module-page generation test now
  asserts manifest v3 digests for both source files, and status drift covers
  matching, mismatching, unreadable and legacy-v2 manifests.

## [0.127.0] - 2026-11-27

### Added

- **Panel citation issues**: the Wiki tab now derives citation problems
  client-side from the manifest and the index. When the index records line
  counts (v6), `#Lx-Ly` citations past EOF are counted per page and shown as
  an `⚠ N` badge with an accessible title; the list header shows an aggregate
  `out-of-range / unchecked` summary. Ranged citations whose file has no line
  count (non-indexed file or an older index) are counted as unchecked, never
  as broken; filesystem existence checks stay in `repowiki-status`.

### Tests

- 471 cases pass (LANG=en and LANG=zh); the client fixture now carries
  `lines` and asserts the summary plus the `⚠ 1` badge for an `#L11`
  citation on a 10-line file.

## [0.126.0] - 2026-11-27

### Added

- **Citation line-range validation**: index schema v6 records `files[].lines`
  (source line count, computed from the text already read during indexing)
  and the reader stays compatible with v2–v5. `repowiki-status` now parses
  `#Lx-Ly` / `#Lx` / `#Lx-y` citations and checks them against the indexed
  line count: zero/negative starts, reversed ranges and ranges past EOF are
  reported in `citationRangeIssues` with bounded page details, while ranged
  citations to existing files without a known line count (non-indexed files
  or an older index) are counted as `unchecked` instead of guessed. The text
  report adds a `Citation ranges` line and a warning; no manifest means no
  range claim.
- **Shared line counter**: `countSourceLines` in `src/util.js` defines the
  line semantics used by the index (empty file = 0, trailing newline does not
  add a line).

### Tests

- 471 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.125.0] - 2026-11-27

### Added

- **Module coupling and instability**: new pure `src/coupling.js` computes
  Martin metrics from cross-module static imports — afferent coupling (Ca,
  distinct modules importing a module), efferent coupling (Ce, distinct
  modules it imports) and instability `Ce/(Ca+Ce)`. Same-module edges,
  self-references and files without a module id are ignored; duplicate module
  pairs count once. `repowiki-status` returns `moduleCoupling` (top 10 by
  instability, then total coupling, then name) and renders a
  `Module instability` line next to module dependency hotspots.

### Tests

- 466 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.124.0] - 2026-11-27

### Added

- **Conservative unused-export audit**: `repowiki-status` reports exported
  symbols that have no named-import evidence. A file is only assessed when it
  has at least one inbound edge and every inbound edge carries named symbols;
  files with no inbound edge (possible entry points) or any unnamed import
  (default, side-effect, C/Go-style) are counted as `skippedFiles` rather
  than guessed. `default` names are ignored, counting is exact even when the
  detail list is capped (10 files, 10 symbols each), and the text report adds
  an `Unused export candidates` line with the skipped count. Output describes
  this as import-evidence, never as dead code.

### Tests

- 462 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.123.0] - 2026-11-27

### Added

- **Wiki citation integrity**: `repowiki-status` now verifies every manifest
  citation (page- and section-level `sources`) against the index and, for
  non-indexed citations such as README files, against the filesystem. It
  returns `brokenCitations` with the distinct missing paths, citation
  occurrences, up to 10 affected pages with up to 10 sources each, and a
  truncation flag; the text report adds a `Broken citations` line and a
  warning points at regeneration. Absolute paths and `..` segments are never
  probed and are reported as broken. When more than 200 filesystem probes
  would be needed, unverified citations are treated as known instead of
  being misreported, with an explicit warning. No manifest means no
  integrity claim.

### Tests

- 457 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.122.0] - 2026-11-27

### Added

- **Affected tests in impact analysis**: `repowiki-impact` now classifies
  impacted files with path heuristics (`test`/`spec`/`__tests__` directories,
  `*.test.*`/`*.spec.*`, `test_*`/`*_test.*`/`*_spec.rb`, and
  `FooTest`/`FooTests`/`FooSpec`/`FooIT` JVM/C#/Swift names) and returns
  `affectedTests` (nearest hop first, up to 50, with `affectedTestsTruncated`)
  in both file and symbol scope. Tests are collected during the full graph
  traversal, so the list stays correct even when impacted details are
  truncated. The render shows an `Affected tests` line, and the first
  verification recommendation names the files to run. Heuristics can
  misclassify; the output describes them as path-based.

### Tests

- 454 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.121.0] - 2026-11-27

### Added

- **Panel core-file ranking**: the single-workspace view now renders a
  `Core files` chip row computed with the same PageRank parameters as
  `src/graph-rank.js` (deduplicated edges, self-references ignored, dangling
  redistribution, damping 0.85, 50-iteration cap). Scores are shown to three
  decimals, chips are keyboard-clickable buttons that open the matching file
  detail, and the row is hidden when the index has no edges. It complements
  the existing fan-in row: PageRank weights indirect importance, so modules
  that are central through their dependents also surface.

### Tests

- 449 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.120.0] - 2026-11-27

### Added

- **Symbol anchors for task context**: `repowiki-context` accepts `symbols`
  (bare names or `path#name`) in addition to paths and a natural-language
  query. Resolved definitions rank first, anchor names drive snippet
  selection, and a query is no longer mandatory when an anchor is supplied.
  Qualified paths reuse the impact tool's path matching (exact/suffix/unique
  basename); a bare name defined in multiple files is reported as ambiguous
  with candidates instead of guessed; unresolved anchors are reported and
  never broadened to file or lexical search. When explicit anchors fail, the
  PageRank repo-map fallback stays off so anchor mistakes are not masked.

### Tests

- 448 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.119.0] - 2026-11-27

### Added

- **PageRank core-file ranking**: new pure `src/graph-rank.js` computes a
  deterministic PageRank over the static import graph (deduplicated edges,
  self-references ignored, dangling mass redistributed, fixed damping and
  convergence bounds, stable tie-breaking by path). `repowiki-status` now
  returns `coreFiles` (top 10, only when the index has edges) and renders a
  `Core files (PageRank)` line, exposing indirect importance that fan-in
  counts alone cannot see.
- **Repo-map fallback for task context**: when `repowiki-context` finds no
  file for a task and the import graph has edges, it lists the top five
  PageRank files as a repo map — every entry marked `(repo map)`,
  `fallback: 'repo-map'` in the structured output, and both the pack caveats
  and the hint state that these files are a starting point, not task
  relevance. Packs with any lexical or document match are unchanged.

### Tests

- 446 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.118.0] - 2026-11-27

### Added

- **Lexical usage evidence in impact analysis**: `repowiki-impact` in symbol
  scope now scans the direct named importers for identifier-boundary
  occurrences of each selected symbol and returns `usages` with
  `path:line` and the trimmed source line. Usage lines that belong to
  import/export lists (including multiline JS/TS, Python `from … import (`,
  Go `import (`, Rust/PHP `use … {` and destructuring bindings) are excluded,
  as are whole-line comments. This is stronger evidence than the import line
  alone while staying honest: strings and trailing comments may match, so the
  output is labelled lexical, never a resolved call graph. Source reads are
  bounded to 20 importer files and 10 sites per symbol (100 total);
  unreadable importers are reported as `usagesUnreadable` (unknown, not
  absent) and file-cap skips as `usagesSkippedFiles`. `includeUsages=false`
  skips source reads entirely.

### Tests

- 438 cases pass (LANG=en and LANG=zh); coverage and benchmarks are recorded
  in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.117.0] - 2026-11-27

### Added

- **Symbol-aware impact analysis**: `repowiki-impact` accepts `symbols` as bare
  names or `path#name`. Direct dependents must have named-import evidence for
  the selected definitions; side-effect-only imports and imports of unrelated
  symbols are excluded. Transitive dependents remain a conservative expansion
  over the reverse file graph, `conservativeImpactedTotal` retains the
  unfiltered file-level upper bound, and unresolved symbols are reported
  without silently widening the analysis to whole files.
- **Budgeted task context packs**: the new `repowiki-context` tool ranks source
  files from identifiers, paths, explicit anchors and card/wiki/accepted-memory
  BM25 hits, then returns relevant symbols, line-numbered source snippets,
  direct imports/dependents, related cycles and fan-in hubs in one Markdown
  evidence pack. The 2,000–40,000 character budget is a hard upper bound
  (default 12,000), source reads and main files are bounded, and omitted source,
  document and relation counts are explicit. No index, an empty query and no
  matching source all degrade with an actionable hint.

### Fixed

- **Multiline static imports**: JS/TS `import { ... } from ...` and
  `export { ... } from ...` statements spanning lines now retain their starting
  line and complete named-symbol evidence (including default-plus-named imports
  and full-line comments inside braces). This repairs both dependency edges and
  symbol-scoped impact analysis on conventionally formatted code.
- **Parser-aware incremental caching**: `index.json` now carries `parserVersion`.
  A parser-rule upgrade invalidates cached `symbols`/`imports` even when source
  digests are unchanged, while preserving correct added/changed/removed
  statistics; subsequent runs resume normal digest-based reuse.

### Changed

- Test suite at 425 cases, green under both `LANG=en` and `LANG=zh`; plugin and
  locale metadata now list all 11 tools. Coverage and benchmark notes are
  recorded in `docs/coverage.md` and `docs/benchmarks.md`.

## [0.115.0] - 2026-11-27

### Added

- **Change impact analysis**: `repowiki-impact` takes the files you plan to
  edit and returns, on the reverse import graph, direct and transitive
  dependents (1–3 hops with bounded detail and exact totals), import cycles
  touching the change (with a representative route), fan-in of the changed
  files, cards (stale flagged) and wiki pages/sections that cite them. Risk is
  an explicit four-factor score (direct dependents, transitive dependents,
  cycles, hub) mapped to low/moderate/high/critical, with prioritized
  verification steps. Path matching accepts absolute paths, suffixes and
  unique basenames; ambiguous inputs list candidates instead of guessing.

### Changed

- Test suite at 415 cases, green under both `LANG=en` and `LANG=zh`; coverage
  numbers recorded in `docs/coverage.md`.

## [0.114.0] - 2026-11-27

### Added

- **Documentation coverage and health**: `repowiki-status` now reports
  `coverage` over files that qualify for a card under the plan complexity
  threshold (not every file), with documented/fresh/stale counts and the
  modules with the largest gaps (up to five); and a `health` score built from
  four weighted components (documentation 40 / wiki 25 / architecture 20 /
  hygiene 15) with grades A–D, each component's score/weight/detail and the
  top four issues. The text report gains both summary lines.

### Changed

- Added pure health tests and status wiring coverage; coverage numbers in
  `docs/coverage.md`.

## [0.113.0] - 2026-11-27

### Added

- **Locale-aware asset fallback**: when no locale is requested,
  `repowiki-cards` (BM25 docs search, `includeMemory` and wiki citations) and
  `repowiki-status` choose the session language if it holds cards/wiki/memory,
  otherwise the other locale that does; an explicit locale stays strict. This
  fixes environment-dependent empty results and false "0 stale" wiki reports
  when assets were generated in `zh` while the host language is `en`. Outputs
  now expose `locale`/`localeRequested`/`localeSource` (plus
  `availableLocales` in status). The panel's card/wiki/memory loaders now
  also require Markdown inside a locale directory, so an empty `en/` no longer
shadows a populated `zh/`.

### Changed

- New `test/asset-locale.test.js`; the whole suite is green under both
  `LANG=en` and `LANG=zh` (three cases previously passed only in zh). Coverage
  numbers in `docs/coverage.md`.

## [0.112.0] - 2026-11-27

### Added

- **Clickable dependency entries**: file paths in the card-detail *Imports* and
  *Dependents* lists are now buttons that open that file's detail (same pane,
  depth reset, localized accessible name); line numbers stay attached to the
  path. Following a dependency chain in either direction no longer requires
  closing the pane. The open-file callback is shared with cycle-route links and
  renamed accordingly (`openFile`).

### Changed

- Test suite at 391 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.111.0] - 2026-11-27

### Added

- **Clickable cycle routes**: files in the card-detail cycle summary are now
  buttons (except the currently open file) that jump to that file's detail,
  with a localized accessible name. Following a two/three-file cycle no longer
  requires closing the pane and locating the other card; the depth selector and
  focus handling behave like any other card open.

### Changed

- Test suite at 390 cases (the hub-click case now follows the cycle link);
  coverage gate numbers recorded in `docs/coverage.md`.

## [0.110.0] - 2026-11-27

### Added

- **Cycle summary in card detail**: opening any indexed file that belongs to an
  import cycle now shows a `⟲` line with the group size and, for two/three-file
  cycles, the representative route (`a.js → c.js → a.js`). The detail pane no
  longer requires hovering the list badge to learn how to break the cycle; files
  without a card still get the line.

### Changed

- Test suite at 390 cases (the hub-click case now also asserts the cycle
  summary); coverage gate numbers recorded in `docs/coverage.md`.

## [0.109.0] - 2026-11-27

### Added

- **Cycle routes in panel badges**: the `⟲` title tooltip on cycle members now
  appends one representative shortest closed path for two- and three-file
  cycles (`a.js → c.js → a.js`), using the same semantics as the status tool.
  The client computes SCCs plus the shortest route locally (12-node cap), so
  the badge keeps its size hint and gains an actionable break point; longer
  cycles still show only the group size.

### Changed

- Test suite at 390 cases (the cycle-badge case now checks the route suffix);
  coverage gate numbers recorded in `docs/coverage.md`.

## [0.108.0] - 2026-11-27

### Added

- **Representative cycle paths**: every file-level import cycle now carries a
  `sample` field — one shortest cycle starting and ending at the same file
  (lexicographically first member, deterministic tie-break), capped at 12 nodes
  (longer cycles return an empty sample instead of a huge path). `repowiki-status`
  renders short cycles as `e.g. a.ts → b.ts → a.ts`, and the wiki synthesis
  prompt lists the same route so architecture sections can point at a concrete
  edge to break.

### Changed

- Test suite at 390 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.107.0] - 2026-11-27

### Changed

- **Bounded warnings in the status report**: the text report now prints at
  most three warnings followed by `… +N more (see the structured warnings
  array)`, while the structured `warnings` array still carries every entry.
  Repositories with dozens of internal-visibility violations no longer bury
  the rest of the report.

### Changed

- Test suite at 389 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.106.0] - 2026-11-27

### Changed

- **Bounded internal-violation warnings**: indexing caps Go `internal`
  visibility warnings at 50 entries and folds the remainder into one summary
  line (`… N more … omitted (capped at 50)`), so a repository with hundreds of
  cross-boundary imports cannot bloat `index.json` or the status output.

### Changed

- Test suite at 388 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.105.0] - 2026-11-27

### Changed

- **Mermaid guidance aligned with the renderer**: the wiki synthesis prompt now
  asks for `flowchart TD`/`flowchart LR` diagrams, wraps nodes of the same
  module or layer in `subgraph` blocks, and keeps node labels short — matching
  the panel's zero-dependency renderer so generated diagrams render as grouped
  boxes instead of falling back to code blocks.

### Changed

- Test suite at 387 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.104.0] - 2026-11-27

### Added

- **Expandable index warnings**: the stat-row warning counter is now a button
  (`aria-expanded` / `aria-controls`) that toggles a full warning list beneath
  the stats, so entries beyond the tooltip's first three become readable in
  place. The tooltip keeps the three-entry preview plus the expand hint, and
  clean indexes still render nothing.

### Changed

- Test suite at 386 cases (the warning case now covers expand/collapse);
  coverage gate numbers recorded in `docs/coverage.md`.

## [0.103.0] - 2026-11-27

### Added

- **Mermaid subgraph groups**: `subgraph name` … `end` blocks inside
  `flowchart`/`graph` fences now render as dashed grouping boxes with the
  group label, drawn beneath edges and nodes. Members keep their existing
  node shapes and cross-group edges still connect; an empty or unusual
  subgraph header falls back to a plain group name. Everything else in the
  renderer is unchanged (unsupported diagram types still fall back to code
  blocks).

### Changed

- Benchmarks refreshed at v0.103.0: 1000 files ≈31 ms / 69 MiB, 5000 files
  ≈120 ms / 97 MiB (serial 32 / 124 ms) — no regression from v0.91.0.
- Test suite at 386 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.102.0] - 2026-11-27

### Added

- **High-fan-in sections on module pages**: deterministic module pages (no
  model calls) now append a *High-fan-in files* section listing up to three
  files in that module with the most distinct importers (duplicates counted
  once, self-imports ignored, ties by path). Cross-module importers are
  included, and the section is omitted when the module has no inbound edges,
  so the risk axis now exists in both theme and module pages.

### Changed

- Test suite at 385 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.101.0] - 2026-11-27

### Added

- **Fan-in hotspots in the synthesis prompt**: `repowiki-generate` now feeds
  the top five most-imported files (distinct importer count, same semantics as
  `repowiki-status`) into the theme prompt, together with an instruction to
  cite them by path when describing change-risk hotspots and never to invent
  such files when the list is empty. Architecture sections get a grounded
  risk axis instead of generic advice.

### Changed

- Test suite at 384 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.100.0] - 2026-11-27

### Added

- **Clickable fan-in hotspots**: each high-fan-in chip in the single-workspace
  view is now a button that opens that file's card detail (same pane as the
  card tiles, reusing the row index), so the risk hint doubles as navigation.
  Chips keep a localized accessible name (`path (N)`).

### Changed

- Test suite at 383 cases (client fixtures exclude the new chip shape from
  card-tile selectors); coverage gate numbers recorded in `docs/coverage.md`.

## [0.99.0] - 2026-11-27

### Added

- **Index warnings in the panel**: the single-workspace stat row shows
  `Index warnings N` whenever `index.json` carries warnings, with a tooltip
  listing the first three entries (plus a remainder count). Go `internal`
  visibility violations and skipped-file notes now surface while browsing,
  without running `repowiki-status`; the row stays hidden for clean indexes.

### Changed

- Test suite at 383 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.98.0] - 2026-11-27

### Added

- **Go `internal` visibility diagnostics**: indexing now checks Go import
  edges against the toolchain rule that packages under `a/b/internal/...` are
  only importable from within `a/b/` (root `internal/` stays open to the whole
  repository, and nested `internal` segments use the innermost boundary).
  Violations are still indexed as edges but reported once each in
  `index.json` `warnings` (and therefore in `repowiki-status`), so a build
  error becomes visible during indexing instead of at compile time.

### Changed

- Test suite at 382 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.97.0] - 2026-11-27

### Added

- **High-fan-in files in the panel**: the single-workspace view shows a
  *High-fan-in files* row with the top three most-imported files (distinct
  importer count, ties by path), using the same semantics as the status tool's
  `Fan-in hubs`. Duplicate imports from one file count once and self-imports
  are ignored, so the row points at the change-risk hotspots without opening a
  session; it stays hidden when the index has no edges.

### Changed

- Test suite at 381 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.96.0] - 2026-11-27

### Added

- **Mermaid diagrams in the panel**: ```` ```mermaid ```` fences inside wiki
  pages and card bodies now render as inline SVG instead of source text. A
  zero-dependency subset covers `flowchart`/`graph` with `TD`/`TB`/`LR`,
  node shapes `[label]`, `(label)`, `{label}`, `((label))`, `[[label]]`,
  `{{label}}`, `[(label)]`, edges `-->`, `---`, `==>`, `-.->` and `|label|`
  edge captions. Layout is deterministic layered (nearest-source order,
  cycles capped at 12 layers) and themed with `--dsw-alias-*` tokens.
  Unsupported diagram types and malformed sources fall back to the previous
  code block, so nothing is lost.

### Changed

- Test suite at 380 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.95.0] - 2026-11-27

### Added

- **Fan-in hubs in the status report**: `repowiki-status` now ranks the files
  with the most distinct importers (`topDependents`, capped at 10, ties by
  path) and renders a `Fan-in hubs:` line. Duplicate imports from the same file
  count once and self-imports are ignored, so the ranking answers "which files
  are riskiest to change" without call-graph guesswork.

### Changed

- Test suite at 379 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.94.0] - 2026-11-27

### Added

- **Reverse impact surface**: `repowiki-cards` accepts `dependents=true` and
  reports which files import each matched file (the reverse of `imports=true`).
  `depth=2..3` walks the reverse import graph breadth-first, so the answer also
  covers indirect dependents — the impact surface of changing a file. Results
  are bounded to 100 entries with an honest truncation flag, render with `←`
  (direct) / `⇠` (transitive) plus the same `N hops` suffix, and reuse the
  existing `depth` parameter.
- **Panel dependents section**: the card detail pane gained a file-level
  *Dependents* list next to *Imports*. One 1/2/3-hop control now drives both
  directions (nearest hop wins, the opened file never lists itself, cycles stay
  finite); `←` marks direct dependents, `↔` mutual imports and `⇠` indirect
  dependents.

### Changed

- Test suite at 377 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.93.0] - 2026-11-27

### Added

- **Panel import-depth switcher**: the card detail pane now offers a 1/2/3-hop
  control for the *Imports* section. The client-side `importsForPath` walked
  only direct edges before; it now runs the same breadth-first expansion as
  `src/references.js` (nearest hop wins, matched file never listed as its own
  dependency, cycles stay finite, bounded to 100 entries). Deeper hops render
  with `⇢` plus a `N hops` suffix, direct edges keep `→`, and mutual edges keep
  `↔`. Reopening a card resets the selector to one hop.

### Changed

- Test suite at 374 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.92.0] - 2026-11-27

### Added

- **Transitive import expansion**: `repowiki-cards` accepts `depth` (1–3,
  default 1) together with `imports=true`. Depth 2–3 walks the import graph
  breadth-first, records each reachable file once at its nearest hop, never
  lists a matched file as its own dependency, and keeps cycles finite.
  Entries gain a `depth` field; the text render marks deeper hops with `⇢`
  and `N hops` while direct dependencies keep `→`. Output stays bounded to
  100 entries with an honest truncation flag.

### Changed

- Test suite at 373 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.91.0] - 2026-11-27

### Added

- **Go multi-module repositories**: nested `go.mod` files (up to 20 per run)
  now contribute their own module prefixes, so imports inside a submodule
  resolve to that submodule's packages instead of being treated as external.
  Resolution tries deeper directories and longer module paths first, keeping
  the root-module behavior unchanged. Go `internal` visibility is still not
  enforced (documented limitation).

### Changed

- Refreshed `docs/benchmarks.md` on v0.91.0 (1000 files ≈ 31 ms, 5000 files
  ≈ 119 ms with the default 8-way read concurrency; serial control included).
- Test suite at 371 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.90.0] - 2026-11-27

### Added

- **Panel cycle badges**: card tiles and list rows now show a `⟲` badge when
  the file belongs to an import cycle (strongly connected component with two
  or more files), computed client-side from `index.edges` with the same
  iterative Tarjan logic as `src/cycles.js`. The badge carries a localized
  accessible name and tooltip (`Part of a N-file import cycle`), so cycles
  are visible while browsing, not only in the detail pane or status output.

### Changed

- Test suite at 370 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.89.0] - 2026-11-27

### Added

- **Panel shows skipped files**: the single-workspace stat row now appends
  `Skipped N` when `index.stats.skipped > 0`, with a localized tooltip
  explaining the cause (unreadable or above the per-file size limit). Zero
  skips keep the row unchanged.

### Changed

- Test suite at 369 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.88.0] - 2026-11-27

### Added

- **Svelte single-file components**: `.svelte` files are indexed with the
  same script-block extraction as Vue. Both `<script context="module">` and
  the instance `<script>` block are parsed with source-accurate line numbers;
  markup and styles produce nothing. `src/sfc.js` now exports the generic
  `scriptBlockText` name, the panel shows `Svelte`, and the card prompt fence
  uses `svelte`.

### Changed

- Test suite at 368 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.87.0] - 2026-11-27

### Added

- **Panel search covers card bodies**: the card list search now scores the
  full card Markdown (purpose, key symbols, pitfalls) in addition to title,
  symbols, tags, summary and path, so a phrase that only appears in a card
  body finds its file. Body and symbol text are lowercased once when rows are
  built (short fields too), keeping per-keystroke cost bounded.

### Changed

- Test suite at 365 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.86.0] - 2026-11-27

### Added

- **Skipped-file accounting**: indexing no longer drops unreadable or
  oversized source files silently. `index.json` gains `stats.skipped` and
  `stats.skippedTooLarge`, a warning names the count, `repowiki-index`
  returns both values and renders `(N skipped)`, and `repowiki-status`
  appends `N skipped` to the index line when non-zero. Cancelled positions
  are not counted, so the number reflects real skips only.

### Changed

- Test suite at 364 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.85.0] - 2026-11-27

### Added

- **Vue single-file components**: `.vue` files are now indexed. A new
  `src/sfc.js` keeps only `<script>` / `<script setup>` block content while
  replacing every other line with a blank, so symbol and import extraction
  reuse the JS/TS parsers with source-accurate line numbers (template and
  style never produce symbols or edges). Relative imports, tsconfig aliases
  and workspace package names resolve exactly as in `.ts`. Symbols follow
  the JS rules (functions/classes/methods and exported constants), and the
  panel shows the readable language name `Vue`.

### Changed

- Test suite at 362 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.84.0] - 2026-11-27

### Added

- **Hatch import roots**: `pyproject.toml` parsing now reads
  `packages = [...]` from `[tool.hatch.build]` and
  `[tool.hatch.build.targets.wheel|sdist]`, using each package directory's
  parent as a Python import root (`src/foo` → `src`). Multi-line arrays are
  supported, single-segment names (already the project root) and `..`/absolute
  values are ignored. This closes the last common build-backend gap next to
  setuptools, PDM and poetry.

### Changed

- Test suite at 359 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.83.0] - 2026-11-27

### Added

- **Module pages flag circular dependencies**: deterministic module pages now
  add a `Circular dependencies` section listing modules that import each
  other in both directions (`imports both ways`). The check runs on the full
  edge counts before the per-direction truncation, so a mutual pair is never
  hidden by the top-8 cap. Pages without mutual imports stay unchanged.

### Changed

- Test suite at 357 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.82.0] - 2026-11-27

### Added

- **Panel detail: outgoing imports**: card details now list the files a
  source imports (`Imports (import-level)`), mirroring the reverse-reference
  block. Entries carry the statement line and named symbols when the index
  has them; a file that also imports back is marked with `↔` instead of `→`,
  so two-file cycles are visible at a glance. Bounded to 8 rows with a
  `+N more` hint, matching the existing reference block.

### Changed

- Test suite at 356 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.81.0] - 2026-11-27

### Added

- **Import cycle detection**: `src/cycles.js` computes file-level circular
  dependencies from `index.edges` as strongly connected components
  (iterative Tarjan, so deep graphs cannot overflow the stack). Groups with
  two or more files are reported largest first, files inside a group are
  sorted, and output is bounded (10 groups, 30 files per group, both with
  honest truncation flags). Self-edges and malformed edges are ignored.
- **`repowiki-status` reports cycles**: the health report now returns
  `cycles` and renders `Import cycles: a.ts ↔ b.ts (+N)` (or `(none)`), so
  architectural cycles are visible without extra tooling.
- **Cycle context for wiki synthesis**: the theme prompt receives up to five
  cycle groups (six files each) plus an instruction to call out circular
  dependencies as an architectural risk and never to invent them.

### Changed

- Test suite at 355 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.80.0] - 2026-11-27

### Added

- **Outgoing import edges in `repowiki-cards`**: `imports=true` returns each
  matched file's outgoing dependency edges as
  `imports: [{path, line?, symbols}]` (plus `importsTruncated`, bounded to
  100 entries) — the complement of `references=true`. Side-effect imports are
  kept with an empty `symbols` list, self-edges are skipped, and results
  follow the match order then the edge order, so output is deterministic.
  The text render adds an `Imports:` block (`→ target:Lx (symbols)`).

### Changed

- Test suite at 346 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.79.0] - 2026-11-27

### Added

- **Module dependency hotspots in `repowiki-status`**: the health report now
  returns `moduleDependencies` (top 10 cross-module import edges, aggregated
  by `summarizeModuleRelations`) and renders them as
  `src → lib (3); …` (or `(none)`), so architecture hotspots are visible
  without running wiki generation.

### Changed

- Test suite at 341 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.78.0] - 2026-11-27

### Added

- **Module dependency context for wiki synthesis**: the theme prompt now
  carries a compact summary of cross-module import edges (module → module
  counts, top 15, computed by `summarizeModuleRelations`) and an instruction
  to use only those directions. This grounds architecture and data-flow
  sections in the indexed graph instead of letting the model invent
  relationships. Self-module edges are ignored and the list is sorted by
  count then path, so prompts stay deterministic.

### Changed

- Test suite at 340 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.77.0] - 2026-11-27

### Changed

- **Angle-bracket includes resolve through include roots**: `#include <core/api.hpp>`
  is now extracted (marked non-relative) and resolved against the
  `include`/`src`/`inc` roots and the project root, matching the common
  `-I include` layout. Quoted includes keep their file-directory-first
  behavior; system headers (`<vector>`, `<stdio.h>`) still produce no edge
  because no indexed file matches. Macro and commented lines stay ignored.
- Test suite at 337 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.76.0] - 2026-11-27

### Changed

- **Directional module relations in module pages**: deterministic module
  wiki pages now separate `Depends on` (outbound import edges) from
  `Depended on by` (inbound edges) instead of merging both directions into a
  single "Related modules" count. Each list is sorted by edge count then path
  and capped at 8 entries, so architecture pages show which way a dependency
  flows.
- Test suite at 337 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.75.0] - 2026-11-27

### Added

- **Language distribution in the panel**: the single-workspace view shows a
  distribution row (`JavaScript 12 · C++ 3 · …`) using readable language
  names, sorted by file count, capped at 8 chips plus a `+N more` counter.
  Data comes from `index.stats.languages` with a fallback to file rows for
  older indexes; the row is hidden when the workspace has only one language.

### Changed

- Test suite at 337 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.74.0] - 2026-11-27

### Added

- **Python custom import roots from `pyproject.toml`**: the indexer now reads
  `[tool.setuptools] package-dir` (inline table), PDM's string form,
  `[tool.setuptools.packages.find] where = [...]`, and `[tool.poetry]`
  `packages = [{ include = …, from = … }]`, adding each directory to the
  Python import roots alongside the existing `src`/`lib` convention. Absolute
  paths and values containing `..` are ignored, so a bad config can never
  point resolution outside the repository.

### Changed

- Test suite at 337 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.73.0] - 2026-11-27

### Changed

- **Readable language labels in the panel**: the language filter and card
  detail now show display names (`JavaScript`, `C#`, `C++`, …) instead of raw
  index ids (`javascript`, `csharp`, `cpp`). Filter values stay the raw ids, so
  saved selections and reads are unaffected; unknown languages fall back to
  their id rather than disappearing.
- Test suite at 335 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.72.0] - 2026-11-27

### Fixed

- **Scala multi-line signatures**: declarations whose parameter list spans
  several lines (and whose body starts after `extends … {`, `=`, or a Scala 3
  `:`) now get correct `endLine` and `parent` ownership. The header scanner
  tracks bracket depth and strings, ignores `=` in default arguments and
  `:` in type annotations, and continues across `extends`/`with`/trailing
  `(`/`,` lines; indentation bodies are measured from the closing signature
  line instead of the `def` line.

### Changed

- Test suite at 335 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.71.0] - 2026-11-27

### Added

- **Nested CMake subprojects**: every `CMakeLists.txt` (not just the root,
  capped at 50 nested manifests) now feeds the stack summary. `find_package`
  occurrences accumulate into `dependencyCounts.cmake`, technologies keep a
  per-manifest `source`, duplicates are de-duplicated across manifests, and
  the project name is taken from the root manifest only so it does not depend
  on traversal order.

### Changed

- Test suite at 334 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.70.0] - 2026-11-27

### Added

- **CMake stack detection**: `CMakeLists.txt` is now a recognized manifest.
  `project()` supplies the project name and every `find_package(<Name>)`
  (case-insensitive, de-duplicated) counts toward `dependencyCounts.cmake`;
  known packages map to technologies (Qt, Boost, OpenCV, Eigen, fmt, spdlog,
  Protocol Buffers, gRPC, Vulkan, SDL, SFML, GLFW, Catch2, GoogleTest,
  nlohmann/json, OpenSSL, zlib, SQLite, libcurl, libxml2, CUDA). Unknown
  packages are counted but never guessed into a technology.

### Changed

- Test suite at 333 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.69.0] - 2026-11-27

### Added

- **C/C++ support (13 languages)**: `repowiki-index` now indexes `.c`, `.h`,
  `.cc`, `.cpp`, `.cxx`, `.hpp`, `.hh`, `.hxx` and `.ipp`. Symbols cover
  class/struct/union/enum/typedef (including anonymous typedefs), functions,
  class methods, constructors/destructors, out-of-class `Foo::bar` definitions
  and prototypes, with multi-line parameter lists, `static` visibility and
  `parent` ownership. Quoted `#include "..."` resolves relative to the file
  first, then through `include` / `src` / `inc` roots and the project root;
  angle-bracket system headers stay edge-free, as do unparsed macro-generated
  declarations (documented limitations).

### Changed

- Test suite at 332 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.68.0] - 2026-11-27

### Added

- **Bounded parallel indexing**: `buildIndex` now reads and parses source
  files with 8-way concurrency by default (`readConcurrency` option, capped at
  16). Results are written back to their traversal position, so the emitted
  index is byte-for-byte identical to a sequential run (stable ordering for
  Git diffs). Cancellation stops dispatching new files; in-flight reads finish
  and the partial result is still reported as `aborted`. Benchmarks: 5000
  files 126 ms → 120 ms on a local synchronous fs, while a remote `ctx.fs`
  (RTT-bound) is the actual beneficiary; a delayed-fs test asserts real
  concurrency stays within the bound and parallel output equals serial output.

### Changed

- Test suite at 329 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.67.0] - 2026-11-27

### Fixed

- **Ruby bare `require` resolution**: a bare `require 'billing/base'` used to
  be resolved relative to the requiring file's directory, which produced
  `lib/billing/billing/base.rb`. It now follows Ruby's `$LOAD_PATH` semantics:
  any `lib/` directory (ordered by depth, then lexicographically) is tried
  first, then the project root, with `.rb`, the literal path and `index.rb`.
  `require_relative` and `.`/`..`-prefixed requires keep resolving relative to
  the file. Aggregator files (`lib/billing.rb` requiring `billing/invoice`)
  now get edges, and external gems still produce none.

### Changed

- Test suite at 328 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.66.0] - 2026-11-27

### Added

- **SwiftPM custom `path:` targets**: `repowiki-index` now parses
  `Package.swift` target declarations (`.target`, `.executableTarget`,
  `.testTarget`, multi-line and string-aware, comments stripped) and maps
  `import Module` to the lexicographically first Swift file under the declared
  `path:`. An explicit declaration wins over the `Sources/<Target>/`
  convention, including when the declared directory has no Swift sources;
  targets relying on the convention keep working, and dependency-array
  `.target(name:)` references are not mistaken for declarations.

### Changed

- Test suite at 327 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.65.0] - 2026-11-27

### Added

- **Python absolute import edges**: `repowiki-index` now resolves
  `import a.b` and `from a.b import c` against the project root and any
  `src` / `lib` layout root (candidate roots are ordered by depth, then
  lexicographically, so edges are reproducible). `from package import name`
  prefers the submodule file (`package/name.py`, `package/name/__init__.py`)
  over the package entry, matching Python's import semantics; relative
  imports behave as before. Standard-library and third-party imports still
  produce no edge.

### Changed

- Test suite at 326 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.64.0] - 2026-11-27

### Added

- **JS/TS alias and workspace dependency edges**: `repowiki-index` now also
  reads `tsconfig.json` / `jsconfig.json` / `tsconfig.*.json` and nested
  `package.json` files (JSONC comments and trailing commas tolerated, capped at
  200 configs). Non-relative imports resolve through:
  - `compilerOptions.paths` (exact and `*` wildcard) and `baseUrl` absolute
    imports, using the nearest config above the importing file so monorepo
    packages do not leak aliases into each other;
  - workspace package names (`@acme/ui`, `@acme/ui/button`) via `exports`
    (string, conditional, array fallback and `./*` wildcards), then
    `main`/`module`/`types`, then `src/index` / `index`.
  External packages still produce no edge; a package whose entry points to an
  unindexed build output falls back to its source entry.
- Exported `stripJsonc` helper for comment/trailing-comma tolerant config
  parsing.

### Changed

- Test suite at 325 cases; coverage gate numbers recorded in
  `docs/coverage.md`.

## [0.63.0] - 2026-11-27

### Fixed

- **Large indexes in the panel**: asset JSON (index and manifests) is read
  with a 120-page budget (up to 600k lines) instead of the 12-page default, so
  indexes for large repositories no longer truncate into invalid JSON and
  surface as "read failed". If truncation still happens it is reported as
  `workspace-file/too-large` rather than a JSON parse error; Markdown pages
  keep the 12-page cap.

### Changed

- Test suite at 320 cases; coverage gate at lines 97.79%, branches 86.74%,
  functions 94.2%.

## [0.62.0] - 2026-11-27

### Added

- **Project context in card prompts**: `repowiki-extract` now passes the
  project name, detected tech stack (≤8) and module paths (≤20) into the card
  prompt, and asks the model to reuse those exact module paths in
  `relatedModules` instead of inventing names.
- **Scala 3 `extension` / `given`**: extension methods are attributed to the
  extended type (without duplicating a type symbol), and `given` instances are
  indexed as variables with body ranges; methods inside a `given` belong to it.

### Changed

- Test suite at 319 cases; coverage gate at lines 97.84%, branches 86.84%,
  functions 94.2%.

## [0.61.0] - 2026-11-27

### Added

- **Theme-synthesis retries**: `repowiki-generate` gains `attempts` (1–3,
  default 2). A thrown model error or an empty page list retries with
  abort-aware exponential backoff (200ms/400ms, capped at 1s); results report
  `attempts`/`retried`, and the rendered line notes retries.
- **Index change counters**: `repowiki-index` reports `added` / `changed` /
  `removed` next to `reused`, so incremental runs show what actually changed
  (`removed` stays 0 when the walk was capped or cancelled, where absence is
  not proof of deletion).

### Changed

- `delayWithSignal` moved to `src/util.js` and shared by extraction and
  generation retries.
- Test suite at 318 cases; coverage gate at lines 97.83%, branches 86.92%,
  functions 94.15%.

## [0.60.0] - 2026-11-27

### Added

- **Swift local target edges**: `import Core` now resolves to the
  representative file of `Sources/Core/` (or legacy `Source/Core/`), so SwiftPM
  multi-target repositories get file-level dependency edges, reverse
  references and panel reference lines. Submodule imports
  (`import Core.Models`) resolve by their first path segment; external modules
  (Foundation, XCTest, ...) are ignored.

### Fixed

- Self-resolving imports no longer create an edge from a file to itself (for
  example a target's representative file importing its own module).

### Changed

- Test suite at 317 cases; coverage gate at lines 97.8%, branches 86.7%,
  functions 94.14%.

## [0.59.0] - 2026-11-27

### Added

- **Incremental wiki synthesis**: `repowiki-generate` now compares the wiki
  manifest's card digest and a new accepted-memory digest. When both match and
  every manifest page still exists, theme synthesis is skipped with no model
  call (`skippedFresh: true`); `force=true` re-synthesizes anyway. Any card,
  memory or missing-page change falls through to a normal run, and skipped
  runs still report orphaned pages.
- **Memory-freshness warning**: `repowiki-status` compares the manifest memory
  digest with accepted entries and warns when the wiki predates memory changes
  (so `stale=0` no longer hides an upcoming regeneration).

### Changed

- Wiki manifest v2 gains an optional `memoryDigest`; manifests without it
  regenerate once. Module and `all` granularity stay deterministic and are not
  short-circuited.
- Test suite at 316 cases; coverage gate at lines 97.81%, branches 86.84%,
  functions 93.95%.

## [0.58.0] - 2026-11-27

### Added

- **Panel symbol search**: card-list search now also matches indexed symbol
  names (weighted below titles), so files can be found by a function or class
  name even before a card exists; the placeholder reads
  "title / path / tags / symbols".
- **Method ownership in `repowiki-cards`**: matched method symbols expose their
  owning type (`parent`, e.g. `run (method:2, in Service)`), both in the output
  schema and the rendered text.

### Fixed

- **Scala 3 indentation syntax**: type bodies and `def` bodies without braces
  (`object App:` / `def run(): Unit =`) now derive their range from
  indentation, so members get the correct `parent` and `endLine` instead of
  being treated as top-level functions.

### Changed

- Test suite at 314 cases; coverage gate at lines 97.8%, branches 86.76%,
  functions 94.05%.

## [0.57.0] - 2026-11-27

### Added

- **Ranked symbol search**: `repowiki-cards` ranks matches by name quality
  (exact > prefix > substring; exported symbols first within a tier), orders
  symbols by rank then line, and orders files by their best match instead of
  raw index order. Queries without a term keep the previous stable index order.
- **Language-scoped retrieval**: `repowiki-cards` gains `lang` and
  `exportedOnly` filters; the Repo Wiki panel adds a language dropdown (shown
  only when the index contains more than one language) that filters the card
  list, with a stale selection cleared when switching workspaces.

### Changed

- Test suite at 311 cases; coverage gate at lines 97.8%, branches 86.83%,
  functions 94.02%.

## [0.56.0] - 2026-11-27

### Added

- **Per-section wiki citation chips**: the card detail "Cited by wiki" panel now
  renders one chip per cited section (up to four, with a `+N` overflow note).
  Clicking a chip opens the page at that exact section, while the page title
  still jumps to the first cited section; each chip carries a
  `page · section` accessible label.

### Fixed

- **Ruby block ranges ignore heredoc bodies and `=begin`/`=end` comments**:
  keywords such as `end` inside heredoc content no longer truncate class or
  method ranges, and commented-out definitions are no longer indexed.
  `list << ITEM` appends are not mistaken for heredoc openers.

### Changed

- Test suite at 307 cases; coverage gate at lines 97.77%, branches 86.63%,
  functions 93.91%.

## [0.55.0] - 2026-11-27

### Added

- **Ruby support**: class/module/def symbols (singleton `self.`, `?!=` suffixes,
  expression-body defs), `attr_reader`/`attr_writer`/`attr_accessor` properties,
  constants, and `require`/`require_relative`/`load` imports with local
  `.rb`/`index.rb` edges; Gemfile stack detection (Rails, Sinatra, RSpec, Puma,
  Sidekiq, ...).
- **Swift support**: class/struct/actor/enum/protocol/extension with
  func/init/typealias symbols; extension methods are attributed to the extended
  type; module-level `import` (including `@testable` and submodule imports) is
  recorded without inventing file edges; Package.swift dependency detection.
- **Scala support**: class/case class/trait/object/enum and def symbols;
  grouped, renamed (`=>`), `as` and `._`/`.*` imports resolved through dotted
  path suffixes; build.sbt dependency detection (Spark, Akka, Cats, ZIO,
  http4s, ScalaTest, ...).

### Changed

- Indexed languages grow from 8 to 11; manifest detection adds `Gemfile`,
  `Package.swift` and `build.sbt`, and `.rb`/`.rake`/`.swift`/`.scala` are
  indexed as source. Swift's module-level imports deliberately produce no
  file-level edges (no guessing).
- Test suite at 305 cases; coverage gate at lines 97.77%, branches 86.53%,
  functions 93.88%.

## [0.54.1] - 2026-11-27

### Added

- **Panel run snapshot**: the single-workspace stats row now renders the last
  extract from `knowledge/<locale>/_index.json` (`lastExtract`), including
  failure and retry counts; a run with failures switches to the error colour
  and `role="status"`, and the line carries the run timestamp as a tooltip.
  Switching to a workspace without a session/assets resets the snapshot so a
  stale run is never shown.

### Changed

- Client tests cover the snapshot line (success, failure styling, and the
  manifest-missing case). A missing `knowledge/` directory (index only) now
  renders an empty card set instead of a read failure. Test suite at 294
  cases; coverage gate at lines 97.65%, branches 86.03%, functions 93.66%.

## [0.54.0] - 2026-11-27

### Added

- **Persisted extract run snapshot**: `knowledge/<locale>/_index.json` bumps
  to schema v2 and records `lastRun` (generatedAt, extracted/skipped counters,
  orphaned, failed, retried, capped, concurrency, attempts, durationMs).
- **Status diagnostics**: `repowiki-status` reads the snapshot and reports
  `lastExtract`, including a readable "Last extract" line; missing manifests
  render "none" instead of failing.

### Changed

- Test suite at 292 cases; coverage gate at lines 97.62%, branches 85.7%,
  functions 93.65%. `docs/compatibility.md` records the knowledge-manifest v2
  contract (v1 still readable).

## [0.53.2] - 2026-11-27

### Added

- **Section-level wiki deep links**: clicking a wiki citation now opens the
  page and scrolls to its first cited section. The client reuses the shared
  heading anchor function, so Markdown headings and the scroll target agree;
  manual page selection/back clears the target.

### Changed

- Test suite at 290 cases; coverage gate at lines 97.62%, branches 85.9%,
  functions 93.6%.

## [0.53.1] - 2026-11-27

### Added

- **Clickable wiki citations**: page titles in the card detail "Cited by wiki"
  section are buttons that switch to the Wiki tab and open that page, with an
  `aria-label` for keyboard/screen-reader users. Stub-React regression covers
  the full jump.

### Changed

- Test suite at 290 cases; coverage gate at lines 97.6%, branches 85.9%,
  functions 93.6%.

## [0.53.0] - 2026-11-27

### Added

- **Extraction retry with exponential backoff**: each file gets `attempts`
  (1–3, default 2) model calls. Thrown errors and unusable structured output
  retry after 200ms/400ms (capped at 1s); explicit model `skip` results are
  terminal and never retried. Backoff is abort-aware, and cancellation is not
  recorded as a file failure.
- **Plan field**: `repowiki-plan.json` gains `attempts`, normalized and
  clamped; the tool parameter overrides it. Results report effective
  `attempts` and the number of `retried` calls.

### Changed

- Test suite at 289 cases; coverage gate at lines 97.6%, branches 86.0%,
  functions 93.6%.

## [0.52.0] - 2026-11-27

### Added

- **Bounded extraction concurrency**: `repowiki-extract` accepts
  `concurrency` (1–4, default from `repowiki-plan.json` or 1) and dispatches
  that many file extractions in parallel. Model calls stay outside the asset
  lock; card writes still enter the per-root critical section one at a time,
  and cancellation stops new dispatches. Failure lists are sorted by path so
  concurrent runs remain reproducible.
- **Plan field**: `repowiki-plan.json` gains `concurrency`, normalized and
  clamped to 1–4; the tool parameter overrides it.

### Changed

- Test suite at 286 cases; coverage gate at lines 97.6%, branches 86.0%,
  functions 93.53%.

## [0.51.0] - 2026-11-27

### Added

- **C# / Kotlin / PHP indexing**: symbol extraction for C#
  (class/interface/struct/record/enum, first-level methods/constructors),
  Kotlin (class/data class/enum class/object/interface, `fun`, constructors,
  nested-type ownership) and PHP (class/interface/trait/enum, methods,
  top-level functions) with visibility flags. `EXTENSION_LANGS` now covers
  eight languages.
- **Local dependency edges**: C# `using` (global/static/alias) resolves through
  a dotted-path index; Kotlin `import` (including `.*` and `as`) uses the same
  index; PHP `use` (group/function/const/alias) resolves case-insensitively
  and literal `require`/`include` paths (including `__DIR__ . '/x.php'`)
  resolve relative to the file.
- **Composer stack detection**: `composer.json` dependencies map to Laravel,
  Symfony, PHPUnit, Doctrine, Guzzle, etc., with package-prefix fallback and
  `dependencyCounts.composer`.
- **Prompt fences**: extract prompts now fence Go/Rust/Java/C#/Kotlin/PHP
  sources with their language identifiers for better highlighting.

### Changed

- Test suite at 283 cases; coverage gate at lines 97.59%, branches 86.0%,
  functions 93.48%.

## [0.50.0] - 2026-11-27

### Added

- **Wiki citation reverse lookup**: `repowiki-cards wikiReferences=true` returns
  the wiki pages and section headings that cite each matched source file
  (`wikiReferences: [{path, slug, title, sections}]`, bounded to 100 entries).
  The panel detail pane shows "Cited by wiki" with page titles and sections;
  both read only `wiki/<locale>/_index.json` (no page re-reads).
- **Wiki manifest v2**: each page now records `sections: [{heading, sources}]`
  alongside the page-level `sources` union, enabling section-level citation
  reverse lookup. v1 manifests remain readable and degrade to page-level.
- **`src/wiki-references.js`**: pure builder/normalizer with `#Lx-Ly` stripping,
  deduplication and bounded lookup; covered by `test/wiki-references.test.js`.

### Changed

- Test suite at 275 cases; coverage gate at lines 97.68%, branches 85.8%,
  functions 93.28%.

## [0.49.0] - 2026-11-27

### Added

- **Line-level reverse references**: index edges now carry `line` (the
  import/use/require statement), and `repowiki-cards references=true` returns
  `referencedBy: [{path, line}]` sorted by path then line. The panel shows
  `path:Lx` sites in the detail pane. Indexes before schema v5 degrade to
  path-only references instead of failing.

### Changed

- **Index schema v5**: `edges[].line` is part of the contract; `readIndex`
  accepts v2–v4 and upgrades derived fields in memory; the next
  `repowiki-index` writes v5.
- Test suite stays at 268 cases; coverage gate at lines 97.61%, branches
  85.8%, functions 93.06%.

## [0.48.0] - 2026-11-27

### Added

- **Symbol-level reverse references**: `repowiki-cards` accepts
  `references=true` and returns, for every matched symbol, the indexed files
  that import it (`references: [{path, symbol, referencedBy}]`, bounded to 100
  entries with `referencesTruncated`). Semantics are import/use/require level
  (not a call graph): side-effect imports and self references are skipped.
- **Panel reverse references**: the card detail pane shows "Referenced by
  (import-level)" with each symbol and its importing files, computed from
  `index.edges` with no extra remote reads.
- **`src/references.js`**: pure, zero-dependency reverse-index builder and
  bounded query helper; covered by `test/references.test.js`.

### Changed

- Test suite at 268 cases; coverage gate at lines 97.60%, branches 85.93%,
  functions 93.01%.

## [0.47.0] - 2026-11-27

### Added

- **Multi-language indexing**: Go (functions, receiver methods, structs,
  interfaces, aliases, exported const/var), Rust (fn, impl/trait methods,
  struct/enum/trait/type, const/static, `mod`, nested `use` groups) and Java
  (class/interface/enum/record, constructors, first-level methods) with
  visibility flags. Extension map, manifest table and symbol dispatch live in
  `src/schema.js` / `src/symbols.js`.
- **Local dependency edges for the new languages**: Go imports resolve through
  the `go.mod` module prefix to the package's representative file; Rust
  `mod`/`crate::`/`self::`/`super::` resolve through crate roots and module
  conventions; Java imports (including wildcard and static-member forms) match
  package suffixes through a class-name index. Unresolved/external imports
  never create edges.
- **JVM stack detection**: `pom.xml`, `build.gradle` and `build.gradle.kts` are
  recognised; Maven/Gradle coordinates map to a shared JVM technology table
  (Spring Boot, JUnit 5, Kotlin, ...) with a groupId-prefix fallback.
- **Git provenance**: `index.json` gains `git: {branch, commit, shortCommit}`
  read from `.git/HEAD` (loose refs, packed-refs, worktrees, detached HEAD) with
  no subprocess. `repowiki-index` and `repowiki-status` report it; the panel
  shows a branch badge. Index schema bumped to v4 (v2/v3 remain readable and
  gain derived fields in memory).
- **Language distribution**: `stats.languages` in the index, exposed by
  `repowiki-index`/`repowiki-status` and summarised in the panel.
- **Multi-locale runs**: `repowiki-extract` and `repowiki-generate` accept
  `locales: ['zh','en']`; work runs sequentially per locale, `byLocale`
  reports counters/pages, and the top-level fields mirror the first locale.

### Fixed

- Accepting or rejecting a memory entry no longer duplicates its heading: the
  body rewrite strips the leading heading after the frontmatter newline.

### Changed

- Test suite at 262 cases; coverage gate still enforced (lines 97.56%, branches
  85.64%, functions 92.89%). `docs/compatibility.md` records the v4 contract.

## [0.46.0] - 2026-11-27

### Added

- **Engineering gates**: TypeScript `checkJs` (progressive: new modules carry
  `// @ts-check`, shared `src/types.d.ts` declares `FsService` / `PluginContext` /
  `ToolDefinitionLike`), ESLint flat config, `npm run typecheck` / `npm run lint`.
- **CI matrix**: Linux and macOS blocking plus Windows canary, Node 22/24;
  coverage gate (lines ≥95, branches ≥85, functions ≥85), secret scan, CodeQL,
  Dependabot, `npm audit`, CycloneDX SBOM artifact.
- **Release automation**: `scripts/release.mjs` (clean tree, CHANGELOG check,
  tests, local commit/tag, never pushes) and a tag-triggered GitHub Release
  workflow; `CONTRIBUTING.md`, `SECURITY.md`, `docs/runbook.md`,
  `docs/compatibility.md`, `docs/benchmarks.md`.
- **Benchmark harness**: `scripts/bench.mjs` (synthetic repo, Node fs adapter);
  measured 1,000 files in 32 ms / 66 MiB and 5,000 files in 123 ms / 86 MiB.
- **ADR-0007**: data versioning and write verification (schema v3, read-back
  checks, explicit non-goal of atomic rename via `ctx.fs`).

### Changed

- Test suite grew to 235 cases; coverage is reported per file in `docs/coverage.md`.

## [0.45.0] - 2026-11-27

### Added

- **`.gitignore` subset** (`src/ignore.js`): root `.gitignore` / `.repowikiignore`
  with comments, `!` negation, anchoring, directory suffixes, `*` / `?` / `**`
  (last match wins); ignored entries are counted (`ignored`) and never consume
  the file budget.
- **Zero-dependency BM25 search** (`src/search.js`): Latin words plus CJK
  unigrams/bigrams, weighted fields (title 3, summary/tags 2, body 1);
  `repowiki-cards` gains `target=symbols|docs|all` and `includeMemory`, returning
  ranked cards, wiki pages and accepted memories with bounded snippets.
- **Module-level wiki**: `repowiki-generate` accepts `granularity=theme|module|all`;
  module pages are deterministic (no model calls), live under
  `wiki/<locale>/modules/`, and every run writes `wiki/<locale>/_index.json`
  (ordering, grouping, `inputDigest`).
- **Stale / orphan detection**: wiki pages carry `inputDigest`; the panel groups
  pages by manifest and flags orphans; `repowiki-status` reports index/cards/wiki/
  memory health, plan source and in-process lock queue (read-only, no LLM).
- **Panel UX**: deferred card search, incremental rendering (120 + load more),
  sort by path/title/updated, tag chips, wiki search, copy-path button,
  tab semantics (`role=tablist/tab`), `aria-live` status, `/` search shortcut.

### Fixed

- Wiki page writes are isolated per page (`failed` list), duplicate slugs are
  renamed (`-2`, `-3`) instead of silently overwriting, and LLM-provided sources
  pass through `sanitizeSources` (index/card whitelist, strict `#Lx-Ly` form).

## [0.44.0] - 2026-11-27

### Added

- **Link allowlist in the panel**: `safeHref` permits only `#anchor`, `http(s)`
  and `mailto`; `javascript:`, `data:`, `vbscript:`, `file:` and protocol-relative
  URLs render as plain text; in-page anchors no longer open a new tab.
- **End-to-end cancellation**: `buildIndex` and `copyTree` accept an `AbortSignal`;
  index/export/import report `aborted` with a hint, and a cancelled index run
  never overwrites the previous `index.json`.
- **Verified writes**: `writeTextVerified` reads back every asset write
  (index, knowledge manifest, cards, wiki pages, memory) and throws on mismatch.
- **Index schema v3**: `files[].module`, `modules[]` and `stats.modules` become
  part of the contract; v2 indexes are upgraded in memory and rewritten as v3 on
  the next `repowiki-index`.
- **Memory integrity**: same slug with a different title gets a hash suffix
  instead of overwriting; same title updates in place; accept/reject records
  `reviewedAt`.

### Changed

- **Lock scope narrowed** (ADR-0005 revised): extract/generate perform model
  calls outside the lock and re-check freshness / manual-edit protection inside
  the write critical section; index/import/edit/memory keep whole-operation locks.

## [0.43.0] - 2026-11-27

### Added

- **Module hierarchy** (aligned with Qoder Repo Wiki, ADR-0006): index entries
  now carry `module` (directory grouping, depth ≤2), and the index carries
  `modules[]` (path / parent / direct files / direct symbols). `repowiki-cards`
  accepts a `module` filter (submodules included) and returns the module tree;
  `repowiki-extract` writes `knowledge/<locale>/_index.json` — a derived JSON
  manifest mapping modules to card slugs.
- **Source grounding**: cards cite the source file and annotate key symbols
  with line numbers taken from the index; wiki pages now render a page-level
  referenced-files block, an auto table of contents (≥2 sections) and
  per-section sources as relative paths with optional `#Lx-Ly` ranges.
  LLM-provided sources pass through `sanitizeSources` (card/index whitelist +
  strict range form) before rendering.
- **Panel module grouping**: the cards tab has a "Group by module" toggle that
  works with both grid and list views; older indexes derive the module from
  the file path on the fly.

### Fixed

- **Concurrent writes** (phase-16 review O5, ADR-0005): all six mutating tools
  (index / extract / generate / import / edit / memory write+accept+reject)
  now serialize per asset root through an in-process FIFO lock, so concurrent
  tool calls or sessions sharing one directory can no longer interleave
  read-modify-write. Read paths (cards / export / memory list) stay lock-free.
  Known limits (in-process only, long lock during LLM dispatch) are documented.

## [0.42.0] - 2026-11-27

### Optimized

- **Empty state styling** (user feedback on "无法滑动"): improved the empty state messages with better padding and presentation. The "loading" and "empty" messages now have consistent visual treatment with the rest of the UI.

## [0.41.0] - 2026-11-27

### Optimized

- **Card row list style** (user feedback: "列表视图下宽度太长了"): converted the card row from bordered cards with `border-radius: 12px` and `marginBottom` to a compact list with a thin `0.5px` bottom border and minimal padding. The new style eliminates visual bulk and aligns with more traditional list views.

## [0.40.0] - 2026-11-27

### Changed

- **Knowledge cards auto-scroll to detail** (user request): when clicking a card, the detail pane now smoothly scrolls into view (centered) so the full content is visible. Guarded for safety in test environments.

## [0.39.0] - 2026-11-27

### Changed

- **Empty states use the host's empty pattern** (practices.md: "Copy spacing,
  font sizes and colors from the host pages"): aligned to
  `dsh-client-ui-schedule/src/client/TaskManagerPage.module.css` — empty
  containers now have `padding: 48px 20px`, centered text, and the host's
  tertiary color at 14px/1.6 line height. This replaces the former minimal
  `p` with muted color. (`--dsw-alias-label-tertiary` already from the
  palette.)

### Changed

- **Card-row & overview stats adopt host's label-tertiary** (practices.md):
  stats now use 11.5px font, 16px line height, color
  `--dsw-alias-label-tertiary` instead of 12px/secondary. Also updated the
  card-row primary text weight from 600 to 500 and its gap from 10 to 16 to
  match the host's row pattern.

## [0.38.0] - 2026-11-27

### Changed

- **Overview rows adopt the official management-list pattern**
  (practices.md: "The Plugin Manager page is the reference for management
  lists"): verified against the shipped `PluginManagerPage.module.css` —
  rows are borderless with `0.5px` hairline separators (`border-l2`, none
  on the last row), `padding: 12px 2px`, gap 16, row titles 13.5px /
  weight 500, secondary lines in the monospace stack at 11.5px / 16 line
  height with `label-tertiary`. Our rows were card chips (bordered,
  radius, 8px margins). The workspace rows now read exactly like the
  sibling host pages' lists. (`--dsw-font-mono` has no CSS definition in
  the shipped styles — the official pages' own mono stack is their
  fallback chain, which we use verbatim; `label-tertiary` joined the
  15 tracked tokens.)

## [0.37.0] - 2026-11-27

### Changed

- **Page structure aligned with the reference pages** (continuing the
  layout audit opened by the scroll bug): the closest sibling page
  (TaskManager, which sits beside our entry in the same automation area)
  uses a two-layer structure — a full-width scroller with the centered
  960px content column inside, so "the 960px column reaches the
  scrollbar". Our single-layer 960px scroller placed the scrollbar inset
  from the viewport edge on wide screens. Restructured to the official
  shape: the outer layer owns scrolling (`height:100%; overflow-y:auto;
  overflow-x:hidden; scrollbar-gutter: stable`), paints the page's base
  background (`--dsw-alias-bg-base`) and sets the sibling pages' base
  typography (14px / 1.6); the inner column carries the 960px width,
  responsive `clamp(24px, 4vw, 48px)` inline insets, 48px bottom inset,
  and the top clearance. DOM regression asserts both layers.

## [0.36.0] - 2026-11-27

### Fixed

- **macOS top-strip clearance** (same layout-audit pass as v0.35.0): the
  shipped AppFrame CSS documents that entry pages in the main panel pad
  their top by `--dsh-frame-top-clearance` (48px on darwin) so leading
  content clears the window's top strip (traffic lights, sidebar toggle);
  the two reference pages (PluginManager, TaskManager) both apply it.
  Our page used a flat `24px` top padding. The root now uses
  `padding-top: calc(24px + var(--dsh-frame-top-clearance, 0px))` —
  platforms without the variable fall back to the previous 24px, and the
  bottom padding widens to 48px to match the reference pages.

### Changed

- The drift checker now also tracks `--dsh-*` layout tokens (definition
  source extended with the layout package's `AppFrame.module.css`);
  13 tokens tracked (9 alias + 4 size).

## [0.35.0] - 2026-11-27

### Fixed

- **The panel page could not scroll** (user report: "知识库页面无法滑动，
  导致信息无法看见"): the page root was a plain padded `div` while the
  host's `mainPanel` is a flex column with `overflow: hidden` — pages are
  expected to manage their own scrolling (verified from the shipped
  `dsh-client-ui-layout` AppFrame CSS, and from the reference
  `PluginManagerPage.module.css`, which uses `height: 100%` +
  `overflow-y: auto` with "the main header and content share one scroller").
  The page root now carries `height: 100%; box-sizing: border-box;
  overflow-y: auto; overflow-x: hidden`, so the whole panel scrolls.
  Regression asserts the scroll declarations on the rendered root.

## [0.34.1] - 2026-11-27

### Fixed

- `npm test` in CI caught a real testing bug: importing
  `scripts/verify-host-tokens.mjs` from `test/react-parity.test.js`
  executed the script's top-level `main()` — with no app.asar on the CI
  runner it exited 3 and killed the test file, and on a machine with an
  asar present it exited 0 and made the test **falsely pass** (no
  assertion ever ran). The script now runs `main()` only as a direct
  entry (`import.meta.url === argv[1]`), so imports stay side-effect
  free. (v0.34.0's tag sits on the red commit; the fix is here.)

## [0.34.0] - 2026-11-27

### Added

- **React parity guard** (`test/react-parity.test.js`): `npm outdated`
  flagged react/react-dom 18.3.1 vs latest 19.3.1 — verified against the
  shipped app instead of guessing: the host's own web-frontend bundle
  embeds **React 18.3.1**, exactly our devDependency pin, so the test
  suite runs against the same API the panel uses at runtime (no reason to
  chase React 19). The new test extracts the host's embedded version from
  app.asar and fails locally when a future host upgrade diverges; skips
  where no app.asar exists (CI), like the token drift check. The asar
  helpers of `scripts/verify-host-tokens.mjs` are now exported for reuse.

### Verified

- `npm audit`: 0 vulnerabilities (the v0.17.0 supply-chain claim still
  holds across all dependency refreshes since).

## [0.33.0] - 2026-11-27

### Fixed

- **O7 — card slug collisions no longer silently overwrite** (deferred from
  the v0.32.0 code review): `cardSlug` normalizes both `src/a b.js` and
  `src/a-b.js` to `src-a-b`, so the second card overwrote the first
  without any report. `writeCard` now reads the target file's frontmatter
  when it exists; if its recorded source path differs, the card is written
  with a stable 8-character hash suffix derived from the source path
  (deterministic across reruns — a refresh of the same file lands on the
  same path). Regression: two colliding paths produce two distinct files
  and the suffixed card keys on its own path.
- **O2 — copy failures carry reasons, not just a count** (also deferred):
  `copyTree` returns a bounded `failed` list ({path, reason}, first 20)
  for unreadable files/directories and depth-capped subtrees; the export
  and import tools pass it through their output schemas and render the
  items, so "50 skipped" no longer means "guess which and why".

## [0.32.0] - 2026-11-27

### Fixed

Findings from an independent code review of the Host side (a subagent read
all 22 `src/` modules; transcript in `docs/checkpoints/phase-16-code-review.md`).

- **F1 — Wiki page slugs are now sanitized** (`src/knowledge.js`): LLM
  output reached `path.posix.join` unsanitized, so a `slug` like
  `../../../../tmp/evil` would write outside the asset directory. Added
  `wikiSlug()` (lowercase + `[a-z0-9-]` whitelist + length cap + empty
  fallback) enforced inside `wikiPath()` so every caller is safe, and a
  `pattern: '^[a-z0-9-]+$'` constraint on the wiki output schema as a
  second line of defense. Cards were already safe via `cardSlug`; the
  Wiki side had no equivalent. Regression: traversal attempts stay inside
  `wiki/<locale>/` on disk.
- **F2 — `hint` is now declared in the six tools' output schemas**: the
  degrade paths returned `hint` while the schemas declared
  `additionalProperties: false` — if the host ever validates execute
  results, every degradation would have failed. Zero behavior change.
- **F3 — cancellation reaches the LLM loops**: `repowiki-extract` now
  checks `exec.signal.aborted` before each subagent dispatch (previously a
  timeout/cancel would keep dispatching activations and record every
  remaining candidate as `failed`, spending LLM budget on a dead run);
  `repowiki-generate` checks before each page write. Both report a
  `Cancelled: …` hint. Regression with a pre-aborted signal.
- **F4 — `capped` no longer lies**: the file budget counts every walked
  file (not just sources), so 5000 non-source files could exhaust it
  while `capped: false` claimed the index was complete. The walk now
  tracks an explicit `stopped` flag and `capped` reports the truth.
  Regression: 150 Markdown files + 10 sources at `maxFiles: 100` yields
  `capped: true`.
- **F6 — memory accept/reject slugs validated**: the `slug` argument
  reached `path.posix.join` without a whitelist (write was safe via
  `slugifyMemory`, accept/reject was not). Non-conforming slugs now get an
  explicit `invalid` status with a hint. Regression: traversal slug
  refused.
- **O1 — `copyTree` depth cap** (24, matching the indexer): an unbounded
  recursive walk over a user-supplied snapshot could stack-overflow on a
  pathological tree.
- **O6 — numeric clamps**: `maxFiles: -1` stopped the walk immediately
  with a misleading `capped: false`; `limit: 0` produced
  `truncated: true` with an empty result. Both clamp to `>= 1`.
- **O8 — extraction prompts use four-backtick fences**: source code
  containing ``` could escape a three-backtick fence and inject
  instructions into the extraction prompt; output stays schema-bound but
  the fence is no longer trivially escapable.

### Changed

- **F5 — the import tool description now tells the truth**: `overwrite`
  merges the snapshot into existing assets and never deletes anything
  (the implementation was always a merge; the description claimed a
  replace). No behavior change.
- `sizeBytes` in index.json is documented as the character count it
  actually is (name kept for compatibility with existing corpora).
- Dead code removed: `listKnowledgeFiles` (no production caller) and an
  unused `outcome` variable in `writeIndex`.

## [0.31.0] - 2026-11-26

### Changed

- **Focus parity for the memory and wiki detail views** (extending
  v0.30.0's card-detail focus management): opening a memory entry or a
  wiki page now focuses its back button; closing (back button or Escape)
  returns focus. One structural difference found and handled: those
  detail views swap the whole panel, so the triggering list item is
  unmounted — returning focus to it would have been a silent no-op on a
  detached node (the first test version caught exactly this). The
  restore now checks `isConnected` and falls back to the corresponding
  tab button, so keyboard users always land somewhere sensible.
- A focus-consistency helper (`openWithFocus` / `closeWithFocus`) is now
  shared by all three detail flows (cards inline, memory/wiki panel
  swaps).

### Added

- Real-corpus fixture gained a memory entry
  (`test/fixtures/repo-corpus/memory/zh/ui-panel-state-machine.md`),
  enabling the DOM focus regression for the memory detail (136/136).

## [0.30.0] - 2026-11-26

### Changed

- **Detail-pane focus management** (the accessibility observation from the
  v0.27.0 review): opening a card's detail now moves focus to the detail's
  close button so keyboard users can act immediately; closing the detail
  (button or Escape) returns focus to the tile that opened it. The focus
  capture duck-types a focusable element instead of relying on a global
  `HTMLElement` (the DOM test harness only sets `document`, where
  `instanceof HTMLElement` throws and the guard would have swallowed the
  failure — the failing tests caught this before release).

### Added

- `test/client-dom.test.js`: focus regression — real click after focusing
  a tile, assert `document.activeElement` is the detail's close button;
  after Escape, assert it is back on the tile (135/135).

## [0.29.0] - 2026-11-26

### Added

- **Release-consistency guard** (`test/pack.test.js`): asserts
  `package.json`'s version equals the newest version heading in both
  CHANGELOG.md and CHANGELOG.zh-CN.md — a version bump without the
  matching changelog entry is now a test failure instead of a silent
  drift. (It caught its own first use: I bumped the version before
  writing this entry and the suite went red until the entry existed.)

### Changed

- README (both languages): test count refreshed to 133 (was stale at
  122 from v0.23.0).

## [0.28.0] - 2026-11-26

### Changed

- **Border radii now use the host's tokens** (practices.md: "Copy spacing,
  type sizes, and row patterns from an existing host page of the same
  kind"). Audited the official Plugin Manager page CSS: it uses
  `--dsw-radius-sm/md` (8/12px, defined in `dsh-client-ui-theme/src/styles/
  base.css`) for its controls and cards. The panel's hardcoded radii are
  now tokenized: buttons/inputs/code blocks → `--dsw-radius-sm` (was 8),
  card tiles/detail panes/page containers → `--dsw-radius-md` (was 10,
  matching the host page's card radius), small pills → `--dsw-radius-xs`
  (was 4); status dots (50%) and tag pills (999) keep their fully-rounded
  form. Literal fallbacks preserve the old values if a token is missing.
- **The drift checker now covers every `--dsw-*` token**, not just
  `--dsw-alias-*` (9 alias + 3 radius = 12 tokens currently). Two rule
  classes: alias (color/semantic) tokens must have a dark-mode override;
  size tokens (radius etc.) need only exist. The collection regex also
  stops mistreating documentation wildcards (`var(--dsw-alias-*)` in
  comments) as tokens.

## [0.27.0] - 2026-11-26

### Fixed

- **Empty-state copy bug** (found by the UI/UX review): when a filter or
  search produced zero rows, the panel rendered the pending-file hint
  ("no knowledge card generated for this file yet") unconditionally —
  actively misleading under the generated/stale filters or a failed search.
  The empty branch now chooses copy by context: `emptySearch` (with the
  query interpolated) when a query is active, otherwise per filter
  (`emptyCards` / `emptyGenerated` / `emptyDone` / `emptyStale`).
  Regression test in `test/client-smoke.test.js`.

### Changed

- **Overview mode now refreshes when the page becomes visible** (the
  visibilitychange handler previously only reloaded the single-workspace
  view, so returning from a generation session showed stale overview
  stats); driven by a new `overviewTick` state in the overview load
  effect.
- Single-workspace mode with no workspace selected now shows a guidance
  line (`pickHint`) instead of an empty body.
- Primary button text uses the official `--dsw-alias-label-on-color`
  token instead of a hardcoded `#ffffff` (the button background lightens
  in dark mode via `state-business-primary`; the on-color token has the
  matching dark override). The drift checker now tracks 9 tokens.

### Added

- `test/icon.test.js`: full-bleed tile guard — the icon must not carry a
  near-origin rect ≥34×34 (artwork.md: Plugin Manager draws the
  surrounding tile; the centered 22×22 card matches the official
  forge-bundle sample). Fills the blind spot the review flagged.
- `docs/checkpoints/phase-14-ux-review.md`: the review transcript,
  applied fixes, and retained observation items.

## [0.26.0] - 2026-11-26

### Changed

- **Icons aligned with the official product treatment** (audited against
  `references/artwork.md` and two first-party samples extracted from
  app.asar):
  - `icon.svg`: was a 96×96 full-bleed blue rounded tile — artwork.md
    says Plugin Manager draws the surrounding tile itself. Redrawn at the
    official 36×36 canvas with a 22×22 gradient card (`#69B9FF`→`#324DE2`,
    the same treatment as the shipped forge-bundle icon) carrying a white
    open-book glyph with light-blue symbol rows.
  - Client sidebar icon (`RepoWikiIcon`): was 96×96 with fixed blue/white
    fills; redrawn as a 24×24 `currentColor` stroked glyph (open book +
    symbol rows, `fill="none"`), matching the product icon set convention
    where color rides currentColor and adapts to both themes.
- Corpus fixture card describing the icon updated (it feeds the client
  render regression).

### Added

- `test/icon.test.js`: guards both icons structurally — 36×36/24×24
  canvases, no `<text>`/`<font>`/`<script>`/`<style>`/`<image>`/
  foreignObject/animation/remote refs, unique local ids, currentColor on
  the sidebar glyph, no residual fixed colors, ≤256 KiB (132/132).

## [0.25.0] - 2026-11-26

### Added

- **Plugin-manager detail page** per `references/plugin-details.md`:
  `docs/detail/DETAIL.md` (+ `DETAIL.zh.md`) is exactly one image line
  referencing a text-free 640×300 feature illustration (`preview.svg`,
  shared across locales — source files → symbol index → knowledge cards and
  wiki pages; no text/fonts/scripts/remote resources, self-contained light
  background so it stays readable in dark themes). Both `locale/{en,zh}.json`
  now declare `meta.detail`; `files` ships exactly `docs/detail` (the
  internal ADR/checkpoint docs stay out of the tarball).
- **Richer plugin metadata**: `meta.description` in both locales now states
  the trigger location ("Repo wiki sidebar entry beside the scheduled-tasks
  icon"), the added LLM requests (extract/generate spawn subagents
  inheriting the session model), the data location, and what turning the
  plugin off does — the fields the detail page is expected to carry.

### Changed

- `test/pack.test.js`: detail-page files are now required in the tarball;
  internal `docs/` trees (adr/checkpoints/coverage) stay excluded.
- `test/locale.test.js`: now also guards the detail document (exactly one
  image line with alt text, image exists) and the SVG conventions
  (640×300, no text/font/script/style/foreignObject/remote refs, ≤5 MiB).

## [0.24.0] - 2026-11-26

### Added

- **Pack completeness guard** (`test/pack.test.js`): runs `npm pack
  --dry-run` and asserts the tarball contains every runtime file (entry
  points, client, loader patch, icon, both locales, every `src/*.js`) and
  excludes dev-only paths (`test/`, `scripts/`, `docs/`, `.github/`,
  CHANGELOGs). The `files` field is hand-maintained — a new `src` module or
  locale silently missing from the shipped bundle was previously
  undetectable by CI. Also asserts `exports` targets are packed and
  runtime dependencies stay empty.
- **The drift checker is now tested itself** (`test/verify-host-tokens.test.js`):
  builds synthetic asar archives (header + byte-offset file layout, the real
  format) in a temp dir and drives `scripts/verify-host-tokens.mjs` through
  its pass / missing-token / no-dark-variant paths with `DSH_APP_ASAR`
  pointed at the fixture. Until now the script only ever ran on machines
  with a real app.asar (CI always skips) — its header parsing and offset
  arithmetic had zero regression protection.

## [0.23.0] - 2026-11-26

### Changed

- **Bilingual facade completeness**: `CHANGELOG.zh-CN.md` added as a
  Chinese summary mirror of this file (cross-linked from both headers);
  `README.zh-CN.md` was stale at v0.20.0 and is now at parity
  (token-evidence and host-drift-check sections, npm scripts, directory
  layout, 122→123 test counts).
- **Plugin metadata updated**: `locale/{en,zh}.json` meta descriptions
  still described the Phase 1 state ("provides repowiki-index and
  repowiki-cards") — now describe the full bundle (deterministic index,
  LLM cards and wiki, cross-session query, import/export, memory review,
  GUI panel) and list all eight tools by name.

### Added

- `test/locale.test.js`: facade-consistency guard — both locale files must
  be valid JSON with meta title/description, and every tool name must
  appear in both descriptions (123/123).

## [0.22.0] - 2026-11-26

### Added

- **Host theme-token drift check** (`scripts/verify-host-tokens.mjs`,
  `npm run verify:host`): parses the local `app.asar`, extracts dsh's own
  bundled CSS, and verifies every `--dsw-alias-*` token referenced by
  `client.js` is still defined by the theme package and has a dark-mode
  (`body[data-ds-dark-theme]`) override. The token list is collected from
  `client.js` itself, so it never goes stale. Exits 3 (skip, not fail) where
  no `app.asar` exists — e.g. CI runners. Also wired as
  `test/host-tokens.test.js`, which skips gracefully in CI and asserts
  locally (122/122 locally, skips on GitHub Actions).
- `npm scripts` (`test`, `test:coverage`, `verify:host`) — previously tests
  were invoked with raw `node --test`.

### Changed

- README: development/testing and upgrade-operations sections now document
  the drift check as part of the per-dsh-upgrade regression pass.

## [0.21.0] - 2026-11-26

### Changed

- **Theme tokens are now statically verified against the app's own CSS**
  (the "official token" claim from v0.13.1 was second-hand — the token
  names were lifted from another official page's stylesheet). By parsing
  `app.asar` (8-byte size header + headerSize + per-file offsets) and
  extracting the bundled stylesheets, the evidence is now primary:
  - `dsh-client-ui-theme/src/styles/design-platform.css` defines **all
    264 `--dsw-alias-*` tokens**, each with a light definition and a
    `body[data-ds-dark-theme]` dark override — dark-mode redefinition is
    real, not assumed.
  - The main web shell CSS consumes `var(--dsw-alias-*)` **348 times**;
    200 of the 233 bundled CSS files reference the alias system.
  - All 7 tokens this panel uses (label-primary/secondary, bg-layer-1/2,
    border-l2, state-business-primary, state-error-primary) are among the
    264. Method and citations recorded in ADR-0004 §5; literal-color
    fallbacks kept as a second safety net.
- **Status dot recolored for distinguishability** (user feedback: the
  generated/pending gray-vs-blue dots were hard to tell apart). The
  "generated" dot now uses `--dsw-alias-state-done-primary`
  (violet `rgb(124,58,237)`, light and dark variants) instead of the
  blue `state-business-primary` — hue distance from the gray pending dot
  is much larger at the 8px render size. Regression assertions added to
  `test/client-smoke.test.js`.

## [0.20.0] - 2026-11-26

### Added

- **Fault-injection DOM suite** (`test/client-faults.test.js`, 8 tests) —
  the degradation chain was previously only proven on the happy path:
  - **The ErrorBoundary is now positively verified under real React**:
    injecting a render-time-throwing element (via the page's `notice` slot)
    yields the inline "Repo wiki panel error: …" message instead of a
    blanked slot, and `componentDidCatch` logs with the `repowiki:` console
    prefix. Before this, the v0.14.0 boundary had never actually fired —
    a wrong class signature would have made it silently useless exactly in
    the failure mode it was built for (the user's "click does nothing").
  - Load failure → error state with the error code interpolated into the
    message + a working retry button.
  - Single-view no-session / no-asset branches; per-workspace failure rows
    in the overview.
  - A corrupt remote result (structural anomaly) skips one card without
    failing the whole enumeration; multi-page reads with a lying `eof`
    still paginate correctly.
  - List view (CardRow render path) now covered.
- DOM test machinery extracted to `test/lib/dom-harness.mjs` (shared by
  the normal-path and fault suites; supports `notice`, `t`, `wrapRead`
  injection points).

### Changed

- Coverage again: overall 94.7% → **96.1%** lines, `client.js`
  91.1% → 95.4% (85.8% functions). Remaining uncovered client lines are
  the sidebar icon (rendered only in the sidebar slot) and defensive
  abort branches.

## [0.19.0] - 2026-11-26

### Fixed

- `repowiki-extract` execute result was missing `skippedManual` and
  `orphaned`, both declared **required** by the tool's output schema —
  the render layer would have printed "undefined manually edited" and the
  result would not have satisfied the declared contract. Both fields are
  now returned (found by the new execute-path coverage, not by a user
  report).

### Added

- **LLM execution paths are now covered by tests with a contract-level
  subagent stub** (`test/tool-llm.test.js`) — previously `runSubagent`
  and the `repowiki-extract` / `repowiki-generate` execute paths (the
  plan's core LLM seam) had zero coverage while the rest of the suite sat
  at 90%+. The fake `ctx.subagents.startActivation` returns
  schema-constrained structured card/page JSON and records every dispatch
  spec; tests assert the activation contract (provider `spawn`,
  `delivery: 'caller'`, `parent` = `exec.agent`, `outputSchema` passed
  through, prompt carries the source path), first-run card writing with
  `sourceDigest`, digest-based skip on re-run, manual-edit protection,
  unreadable-source and unusable-card failure reporting, and Wiki
  generation consuming cards.
- `test/spawn.test.js`: `runSubagent` contract (activation spec shape,
  dispose semantics on success/failure, readable errors for missing
  capabilities) and `getLocale` env mapping.
- Coverage measurement is now part of the quality loop
  (`node --test --experimental-test-coverage`): overall line coverage
  89.9% → 94.7%, `spawn.js` and `card-schema.js` at 100%.

## [0.18.0] - 2026-11-26

### Added

- **Multi-workspace overview (ui-plan slice 2)**: the Repo Wiki panel now
  defaults to an overview mode listing every workspace as a row — title,
  path, a generated/not-generated status dot, per-workspace stats (files /
  symbols / cards / docs / last index time), and the same status vocabulary
  as the single view ("not generated yet", "no session"). Clicking a row
  drills into the existing single-workspace panel; the header has
  Overview/Workspace mode toggles and the workspace picker still works.
  The plan's technical concern ("cross-workspace aggregation may need a
  new host data plane") resolved itself: each workspace entry already
  carries `sessionIds`, so `loadWorkspaceStats` reuses the same per-session
  scope channel as the single view (3 concurrent workspaces, ~3 remote
  calls each).

### Fixed

- Style warning on primary buttons (mixing shorthand `border` with
  longhand `borderColor` during rerender) — primaryStyle now overrides
  with the same shorthand form.

### Changed

- Test suite 97 → 99: stub test for the overview (three workspaces:
  generated / empty / no-session, drill-in via picker) and a DOM test
  driving the overview drill-in with a real click on two workspaces.

## [0.17.0] - 2026-11-26

### Added

- **DOM integration test with real React + jsdom** (`test/client-dom.test.js`):
  the stub tests call `props.onClick()` directly, bypassing the browser event
  chain — so the user's reported "clicking a card does nothing" could never be
  reproduced. The new suite renders `RepoWikiPage` with real React 18 into a
  jsdom DOM and dispatches **real** events: a `change` on the workspace select
  to load the real-corpus fixture, `click` on every generated card tile (React
  synthetic-event root delegation, real target hit-testing), and a `keydown`
  Escape to close the detail pane. Result: every generated card opens a detail
  region, no `actionFailed` message surfaces, Escape closes the detail. The
  event-level wiring is verified healthy — the historical click symptom is not
  reproducible at this layer.
- `test/lib/corpus-fixture.mjs`: shared corpus loader + fake remote
  (RemoteResult contract, pagination semantics) extracted from the real-corpus
  test for reuse by the DOM suite.

### Changed

- Dev-only test dependencies added (`react`, `react-dom` 18.3.1, `jsdom`,
  all MIT, 0 vulnerabilities). The shipped plugin keeps **zero npm runtime
  dependencies** — `client.js` uses the host's React at runtime; the tests
  only need the same API surface. CI now installs dev dependencies before
  running the suite; the local link-based bundle install still passes the
  supply-chain policy (`link:` protocol does not pull dev dependencies).

## [0.16.0] - 2026-11-26

### Added

- **Real-corpus client regression test** (`test/client-real-corpus.test.js`):
  the smoke-test fixtures are hand-written tidy Markdown, but cards in the
  wild are LLM-generated (mixed heading levels, inline markup, fenced code).
  The new test feeds this repository's own `.dsh-repowiki/` corpus through
  the exact panel render path and asserts every generated card opens a rich
  detail view (renderMarkdown), pending rows fall back cleanly, and the Wiki
  tab browses page by page without throwing. This produced the decisive
  evidence that the renderer is healthy on real content.
- **Event-handler guard** in the web client: React error boundaries do not
  catch errors thrown in event handlers (onClick/onChange), so a handler
  throw showed up as "click does nothing". All interactive handlers
  (reload, generation actions, tabs, filters, view toggle, card open/close,
  wiki/memory open/close) are now wrapped in a guard that turns synchronous
  throws and async rejections into a readable status line
  ("Action failed (open-card): …"). Combined with the v0.14.0 render-time
  ErrorBoundary, both failure modes are now user-visible instead of silent.
- **CI gate** (`.github/workflows/tests.yml`): `node --test test/*.test.js`
  on Node 22 and 24 for every push/PR — closes the last undone hard clause
  of the plan's upgrade-resilience checklist (§10.3-8).

### Changed

- Test infrastructure deduplicated: the minimal React stub (hooks,
  createElement with error-boundary simulation, tree walkers) moved to
  `test/lib/stub-react.mjs` and is shared by the smoke test and the
  real-corpus test (~160 duplicated lines removed).

## [0.15.0] - 2026-11-26

### Changed

- DRY refactor: the `cwdOf` helper (session cwd with `workingDirectory`
  fallback) duplicated across 8 tool files, the `resolveTarget` helper
  duplicated in repowiki-export/-import, and the JSON frontmatter
  serialize/parse logic triplicated in `render.js` / `knowledge.js` /
  `memory.js` (parse also duplicated with a different schema constant) are
  now consolidated in `src/util.js` (`cwdOf`, `toAbsPath`,
  `encodeFrontmatter`, `parseFrontmatter`). Behavior is byte-identical
  (same regex, same JSON formatting, same POSIX separator normalization);
  net −139 lines of duplicated source.
- `knowledge.cardFrontmatter` is removed (it was a thin wrapper over the
  now-shared `encodeFrontmatter`); `tool-edit` calls `encodeFrontmatter`
  directly. `parseCard` and `parseMemoryText` delegate to the shared
  `parseFrontmatter` with their own schema constant.

### Added

- `test/util.test.js`: 9 tests pinning the extracted helpers (cwd fallback
  paths, relative/absolute resolution, frontmatter round-trip, schema
  mismatch and malformed-input nulls). Suite now 90/90.

## [0.14.0] - 2026-11-26

### Added

- A page-level `ErrorBoundary` now wraps the Repo Wiki panel: a render-time
  throw renders a readable inline error line ("Repo wiki panel error: …")
  instead of blanking the whole `main` slot (per dsh-doc ui-plugin.md: "a
  throwing component blanks your slot entry"). `componentDidCatch` logs to
  the console with the `repowiki:` prefix for on-site diagnosis.

### Tooling

- The client smoke-test React stub now supports class components
  (`isReactComponent` marker, `getDerivedStateFromError` error-boundary
  simulation) so ErrorBoundary-shipping code paths are exercised (81/81).

## [0.13.1] - 2026-11-26

### Fixed

- Dark-mode adaptation of the web client: the CSS custom-property names used
  before (`--dsw-alias-color-text/-muted/-border/-surface/-primary/-subtle`,
  54 usages) do not exist in this DSH build, so every `var()` fell back to a
  light literal and dark mode rendered as white-on-white (the wiki `a.js`
  inline-code case the user saw). Replaced with the names verified from the
  shipped official pages (`dsh-client-ui-schedule`, `ui-sidebar-documentpreview`):
  `--dsw-alias-label-primary/secondary` (text), `--dsw-alias-bg-layer-1/2`
  (surfaces incl. code blocks), `--dsw-alias-border-l2`,
  `--dsw-alias-state-business-primary` (primary), `--dsw-alias-state-error-primary`
  (danger). The mapping is recorded in the client.js header comment.
- ADR-0004's unverified token note is now resolved with the verified list.

## [0.13.0] - 2026-11-26

### Changed

- Wiki and memory detail views now render the page as **formatted text
  instead of raw Markdown source**. The web client ships a zero-dependency
  Markdown renderer (`renderMarkdown` + `inlineText`) that parses headings,
  code fences, unordered/ordered lists, blockquotes, rules, bold, inline
  code, and links into host React elements; frontmatter blocks are skipped
  (no third-party client packages, per the plugin stability rules).
- Card details show the **full card body** (all sections: summary, purpose,
  key symbols, pitfalls, related modules), rendered with the same renderer,
  instead of only the summary line — the details no longer feel clipped.
- `loadCards` keeps the full body alongside the summary.

### Tests

- A rendering test asserts formatted output: card details contain the
  key-symbols section text, no `##` source markers, no frontmatter JSON;
  wiki details show the body without frontmatter (81/81 green).

## [0.12.0] - 2026-11-26

### Added

- Panel memory view (web client): a "Memory" tab beside Cards / Wiki lists
  `.dsh-repowiki/memory/<locale>/` entries with a status pill
  (accepted / pending / rejected colored) and opens one entry's raw text
  with a back control. Escape closes the details of both cards and memory.
- The panel reload now also harvests memory entries through the same
  `ctx.remote.workspaceFiles` channel (`loadMemoryEntries`, tolerant of a
  missing memory directory).
- Session memory is now visible in three places: wiki synthesis (v0.10.0),
  search (`includeMemory`, v0.11.0), and the panel (this release).
- Tests: memory tab list + detail with state pills (80/80 green).

## [0.11.0] - 2026-11-26

### Added

- `repowiki-cards` now consumes accepted session memory: a new
  `includeMemory` flag (default false) attaches accepted `repowiki-memory`
  entries to the search result, filtered by the same query substring against
  title, tags, and body. The render output lists matched memory titles.
- This closes the memory visibility loop alongside v0.10.0: accepted entries
  are reachable both from wiki synthesis and from cross-session search.
- Tests: includeMemory paths (default off, empty query, query filter, pending
  excluded) with LANG isolation (79/79 green).

## [0.10.0] - 2026-11-26

### Added

- Memory consumption side: `repowiki-generate` now reads accepted session
  memory entries (`listMemory(status: 'accepted', withBody: true)`) and folds
  them into the synthesis prompt as authoritative project conventions and
  decisions (title + first body line, capped at `MAX_MEMORIES_IN_PROMPT`).
  The output adds `memoriesRead` so runs report how much memory was used.
- `listMemory` gained an optional `withBody` flag returning the entry body
  (frontmatter and heading stripped).
- `generatePrompt` accepts an optional `memories` argument; the empty case
  renders `(none)` so prompts stay stable.
- Tests: prompt injection and withBody branches (78/78 green).

## [0.9.0] - 2026-11-26

### Added

- `repowiki-edit` tool (completes the plan's Phase 3 list): hand-edit
  knowledge cards. `create` adds a manual card whose `path` may sit outside
  the index (an orphan manual card — it survives export/import because the
  whole asset tree is copied, and `repowiki-extract` never refreshes it since
  it is marked `manuallyEdited` and, when outside the index, not even a
  candidate). `update` rewrites an existing card (title/tags override when
  given; body replaces the text when given, otherwise the text is kept) and
  sets `manuallyEdited: true` so auto-refresh stops touching it. Pure file
  operations over `ctx.fs`, no model calls.
- `knowledge.js` exports `cardFrontmatter` so manual edits reuse the exact
  frontmatter shape of generated cards.
- The plan's `state.json` marker for manual edits is folded into the card
  frontmatter itself (recorded in `docs/checkpoints/phase-3b.md`).
- Tests: create/update end-to-end round trip with the failure hints
  (76/76 green).

## [0.8.1] - 2026-11-26

### Fixed

- Panel data reads (web client): `remote.workspaceFiles.read` / `list` return
  a `RemoteResult` — `{ok: true, value}` on success and `{ok: false, error}` on
  failure, and the call **never rejects** (dsh-api-remotes' RemoteResult
  contract, confirmed in the dsh-api-workspace-files README and
  RemoteResult type). The client previously consumed the payload directly, so
  every load failed with a spurious `workspace-file/bad-read`. The client now
  unwraps `.value` and carries `error.code` into the panel's failure branch
  (so "not yet generated" still degrades to its own hint). Smoke-test fakes
  now use the same RemoteResult shape.

## [0.8.0] - 2026-11-26

### Added

- `repowiki-memory` tool (Phase 4, first step): persist knowledge learned in a
  session into `.dsh-repowiki/memory/<locale>/` and review it. `write` saves an
  entry (title, body, optional tags and related file path; status defaults to
  `pending`, `accepted` trusts it immediately), `list` shows entries by status
  (default pending), and `accept` / `reject` close the review loop. Entries are
  plain Markdown with a JSON frontmatter, travel with Git, and are readable by
  later sessions.
- `src/memory.js`: `slugifyMemory` (pure-ASCII titles fall back to a timestamp
  slug), `writeMemory` / `listMemory` / `setMemoryStatus` over `ctx.fs`.
- Deviation from the plan recorded in `docs/checkpoints/phase-4a.md`: the
  plan proposed auto-harvesting candidates by projecting the session log;
  the implementation has the model write candidates explicitly (lower noise,
  consistent with the tools-are-model-invoked architecture). The review loop
  is unchanged.
- Tests: storage unit tests and an end-to-end write → list → accept → reject
  tool round trip (75/75 green).

## [0.7.0] - 2026-11-26

### Added

- Panel slice 3 essentials in the web client:
  - **Update detection**: cards whose frontmatter `sourceDigest` differs from
    the index `digest` are counted as stale; the stats row shows an
    "N cards need an update" hint and a **Stale** filter lists exactly those
    cards.
  - **Wiki tab**: a Cards / Wiki tab pair; the wiki tab lists
    `wiki/<locale>/` pages (title from frontmatter) and shows a page's raw
    Markdown text with a back control.
- `loadCards` now harvests `sourceDigest`; `countWikiDocs` was replaced by
  `loadWikiEntries` which returns titles, generation times, and full text.
- Smoke tests extended with stale-detection and wiki-browsing scenarios
  (70/70 green).

## [0.6.0] - 2026-11-26

### Added

- `repowiki-export` tool: copies the whole `.dsh-repowiki/` knowledge base
  into a directory snapshot (Markdown and JSON assets only, no archive
  format, no model calls). Relative targets resolve against the session
  directory; a non-empty target is refused unless `overwrite=true`.
- `repowiki-import` tool: restores `.dsh-repowiki/` from a snapshot
  directory (symmetric with export). Existing assets are protected unless
  `overwrite=true`; the imported `index.json` is verified for schema
  compatibility and a mismatch is reported as a rebuild hint.
- `src/transfer.js`: `copyTree` / `dirHasContent` — pure `ctx.fs` copying
  with per-file fault tolerance (unreadable files are counted as skipped,
  never abort the transfer).
- Tests: transfer unit tests plus an end-to-end export → wipe → import
  round trip through the real tools (68/68 green).
- Phase 3 is now complete: incremental reindexing, card refresh,
  manual-edit protection, orphan reporting, import/export.

## [0.5.1] - 2026-11-26

### Added

- Manual-edit protection: a knowledge card whose frontmatter carries
  `manuallyEdited: true` is never auto-refreshed by `repowiki-extract` when
  its source file changes (`force: true` still overrides); the run reports
  the protected count as `skippedManual`.
- Orphaned card reporting: `repowiki-extract` counts cards whose source file
  is no longer in the index (deleted or renamed sources) and reports them
  as `orphaned` — reported only, never deleted (a destructive cleanup
  remains a deliberate, later step).
- Unit tests for `cardIsProtected` and `countOrphaned` (63/63 green).

## [0.5.0] - 2026-11-26

### Added

- Content-digest incremental reindexing (Phase 3, first step): every indexed
  file entry now carries a `digest` (first 12 hex chars of sha256, computed
  with the built-in `node:crypto`); `repowiki-index` reuses the previous
  index entry for files whose digest is unchanged and reports the count in
  its output (`reused`). `incremental: false` forces a full rebuild; an
  index written by an older version is rebuilt from scratch (index
  `schemaVersion` bumped to 2, the read side keeps its rebuild-prompt
  degradation).
- Knowledge cards now record `sourceDigest` in their frontmatter;
  `repowiki-extract` skips a card only while its recorded digest still
  matches the file, and refreshes it when the source changed (old cards
  without a digest are re-extracted once, `cardIsFresh` is exported and
  unit-tested).
- Tests for the incremental paths: indexer reuse/change/delete
  (`test/indexer.test.js`), tool-level `reused` and `incremental: false`
  behavior and digest freshness (`test/tools.test.js`), and frontmatter
  `sourceDigest` rendering (`test/render.test.js`).

## [0.4.0] - 2026-11-26

### Added

- Slice 1 of the Repo Wiki panel (web client): after picking a workspace the
  page reads `.dsh-repowiki/` through `ctx.remote.workspaceFiles` (authorized
  by any member session of that workspace, per `WorkspaceView.sessionIds`)
  and renders: file/symbol/card/doc counts and latest update, an
  all/generated/pending filter (pending = listed in `index.json` without a
  card), a search box, grid and list views, and an inline details pane for a
  card (summary, tags, generation time; Escape closes).
- Generation buttons keep the validated
  `ctx.uiWorkspace.startSession(workspaceId, ...)` flow (ADR-0004); the panel
  reloads when the page becomes visible again.
- Client smoke tests (`test/client-smoke.test.js`): a minimal React/hook
  stub mounts the page against a fake `remote.workspaceFiles` and covers the
  load → filter → render chain and the "not yet generated" branch.

## [0.3.0] - 2026-11-26

### Added

- Web client module (`client.js`, registered via `dsh.client.platform: web`):
  a "Repo wiki" sidebar entry beside the scheduled-tasks icon and a keyed
  standalone page. The page lists workspaces (subscribed to
  `ctx.workspaces`) and offers four generation actions (index / cards /
  wiki / all); generation runs in a session of the chosen workspace via
  `ctx.uiWorkspace.startSession` (ADR-0004). Hand-drawn SVG icon, zero
  client npm dependencies.

### Fixed

- Generation page selects a workspace instead of a directory picker.

## [0.2.0] - 2026-11-26

### Added

- `repowiki-extract` tool: one spawn subagent per file (inheriting the
  session model) generates a knowledge card (purpose, key symbols,
  pitfalls, related modules) into `.dsh-repowiki/knowledge/<locale>/`.
- `repowiki-generate` tool: reads only the cards + tech stack and
  synthesizes theme-grouped Wiki pages (Markdown + optional mermaid
  diagrams) into `.dsh-repowiki/wiki/<locale>/`.
- Project plan file `.dsh-repowiki/repowiki-plan.json` (Git-shared):
  `exclude` / `includeOnly` / `maxCardsPerRun` / `cardComplexityThreshold`.

## [0.1.0] - 2026-11-25

### Added

- `repowiki-index` tool: deterministic (zero-LLM) symbol-level index —
  symbol tables, import dependency edges, tech-stack detection — written
  to `.dsh-repowiki/index.json` (Git-shareable).
- `repowiki-cards` tool: cross-session read-only query filtered by symbol
  name / kind / path.
- Zero npm runtime dependencies, zero build tooling: plain ES Modules
  with hand-written `ToolDefinition`; installs and runs from a local
  directory.
