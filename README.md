# CombLang

CombLang is a browser-first TypeScript-shaped circuit DSL for Factorio 2.1, with shared compiler/runtime support for the CLI and browser Worker. It has no backend or project-owned Factorio component. The checked-in architecture and implementation notes live in [`docs/architecture.md`](docs/architecture.md).

The current repository implements the completed Phase 0–8 foundation, from the parser and Factorio semantics kernel through executed TypeScript-shaped source, ownership, testbench/prototype environments, persistent schema-configured Entity handles, exact generated combinator configurations, and bounded blueprint parameterization:

- one parser API shared by Node and the browser;
- stable source file IDs and half-open source spans;
- normalized syntax diagnostics;
- a CLI that checks syntax, DSL semantics, executed elaboration, topology, and wire colors;
- a responsive source editor with CodeMirror 6 by default on desktop and mobile, plus an optional native textarea mode;
- a reload-safe draft isolated per browser tab, a persistent compiler Worker, and production offline asset caching;
- a responsive browser workbench with a compact simulation timeline, a waveform, and copyable blueprint JSON;
- initial `SignalId`, Factorio `int32`, `SparseBus`, network aggregation, and synchronous tick-kernel primitives;
- arithmetic and decider combinator evaluation, including wildcard and one-tick device adapters;
- a direct elaboration runtime that builds EG/NCIR, solves red/green constraints, and materializes a synchronous simulation;
- package boundaries for compiler, runtime, layout, and renderer.
- explicit zero-tick `destination.take(source)` Network union with runtime move tracking and EG/NCIR identity collapse.
- executable `Readonly<Network>` and `Ref<Network>` function borrows with alias-safe runtime enforcement, expiry checks, and color-qualified requirements.
- explicit `Move<Network>` function transfer with caller-alias invalidation, owned returns, and recursive array/plain-object return handling.
- ordinary variable, destructuring, array, and object aliases that share one Network ownership token, with `slot = Transform(slot)` replacement after a `Move<Network>` return.
- immutable `pair(a, b)` both-colors input views with summed signal reads, opposite-color constraints, simulation, and blueprint wiring.

The bundled provider also enables structural shared-call wiring for complete,
reviewed circuit-connector records across single-definition, orientation-array,
four-orientation, turret, proxy-container, power-switch and electric-pole
families. Explicit copper wiring also connects authorized pole and power-switch
endpoints. These are structural exports; device simulation, electrical behavior
and native game acceptance remain separate from this support. See the
[Entity connector matrix](docs/api/entity.md#connections-and-readable-projections).

## Roadmap

- [x] Phase 0 — repository/core skeleton: workspaces, shared IDs and spans, CLI, CI, and the browser/Node parser boundary.
- [x] Phase 1 — Factorio semantics kernel: int32 values, sparse buses, arithmetic/decider semantics, wildcards, and synchronous simulation.
- [x] Phase 2 — direct elaboration runtime: EG/NCIR, session-bound handles, attachments, provenance, color solving, and the MemoCell integration slice.
- [x] Phase 3 — executed source compiler: conservative semantic checks, DSL-sensitive JavaScript transformation, runtime elaboration, provenance, color solving, CLI validation, and the browser workbench.
- [x] Phase 4 — ownership, multi-network syntax, eager Combinator identity/output lanes, semantic/runtime boundary hardening, session values, and complete CLI/browser/EG/NCIR acceptance coverage.
- [x] Phase 5 — deterministic testbench, external-world adapters, traces and interactive timelines; browser-first prototype environments with reproducible `factorio.exe --dump-data` normalization, bundled and custom modpack profiles, identity-bound provenance, persistence, integrity checks, and offline lifecycle.
- [x] Phase 6 — persistent physical Entity identity, provider-authorized generic and modded construction, explicit connector binding and placement, profile-free replay transport, bounded raw and schema-checked Blueprint configuration, structural family facades, and separately tracked structural/implementation/native evidence.
- [x] Phase 7 — exact Constant/Arithmetic/Decider and deterministic Selector computation; linked physical Entity transport; ergonomic Constant sections; generated one-device condition/output configurations; bounded provenance, replay, blueprint, CLI/Worker, and model acceptance with native-evidence limits kept explicit.

- [x] Phase 8 — complete blueprint parameterization and its bounded native export.

  <details>
  <summary>Completed scope and native evidence</summary>
  - [x] Implement bounded lossless exchange and canonical source reconstruction for supported Constant, Arithmetic, Decider and Selector configurations; retain import locations and omitted defaults while preserving the original document.
  - [x] Share the immutable native projection and atomic source binding across CLI, Worker and host previews. The bounded slot table includes number/Signal parameters, fixed-quality views, local numeric expressions, recipe amounts and `.stackSize`; formulas retain recognized dependencies, while unknown explicit formula strings remain opaque metadata.
  - [x] Keep the Factorio 2.1.24 parameter matrix and stack-size/quality capture as concise fixture evidence: [parameter matrix](packages/compiler/src/fixtures/native-parameter-matrix-placed.blueprint.json) / [provenance](packages/compiler/src/fixtures/native-parameter-matrix-placed.provenance.json), [stack-size and quality](packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json) / [provenance](packages/compiler/src/fixtures/native-stack-quality-placed.provenance.json). These assert bounded stored fields; they do not establish ticking, editing or save/reopen behavior.
  - [x] Compare concrete CLI and Worker binding results, reset behavior and lossless exchange using the same captured source; this is host evidence, not real-browser acceptance.
  - [x] Capture formula-only and transitive Number rows across editor confirmation and reopening, then verify the controlled placement: [sanitized template](packages/compiler/src/fixtures/native-formula-retention-template.blueprint.json), [placed blueprint](packages/compiler/src/fixtures/native-formula-retention-placed.blueprint.json), and [provenance](packages/compiler/src/fixtures/native-formula-retention.provenance.json). In Factorio 2.1.24 with the listed mods, the reopened template retained all five rows; placement with x=4 stored normal virtual-signal counts 4, 7, 11, 4, 22 and the unchanged anchor 913579. The capture automation did not observe the owner's confirmation action; general formula grammar, cycle/error behavior and world save/reload remain unverified.
  - [x] Define the bounded formula contract: typed numeric DAG projection and recognized explicit-string dependency retention; unknown formula syntax remains opaque. Factorio owns string evaluation and cycle/error behavior; a general local evaluator is outside this contract.
  - [x] Record the Section multiplier boundary: local finite-double Number/expression binding and concrete export work; symbolic native multiplier export remains unsupported. The captured raw multipliers retained their originals, so no native substitution or silent freezing is promised.
  - [x] Complete the reviewed dependency minimum with ingredient Signal/amount and item `.stackSize` references; other properties are explicit unsupported scope, not an unbounded completion target.

  </details>

- [ ] Phase 9 — browser workbench, interactive schematic inspection, and source-linked editing.
  - [x] Omit unused source Network declarations during blueprint import while verifying every physical object and native endpoint component.
  - [x] Extend verified blueprint-to-source import to exact profile-backed ordinary Entities, including mixed combinator/Lamp circuits, with schema-checked configuration, incremental bounded source emission, and no semantic producers for physical-only objects. Native Factorio acceptance and exact wire-edge fidelity remain unverified.
  - [x] Run interactive simulation in a dedicated Worker with cancellable runs, session freshness, bounded history/value pages and safe snapshot editing. Local browser smoke is recorded; large RAM and Android performance remain unverified.
  - [x] Remove repeated full-input aggregation and quadratic candidate deduplication during EACH simulation; preserve circuit values, quality identity and tick latency.
  - [x] Unify interface/editor text defaults and keep simulation controls visible above one scrolling data region on desktop and narrow screens. Fixed readable sizes are implemented; user text-size preferences are not included.
  - [x] Move Blueprint import/export tools to the left workspace surface without replacing the active debugger or central document.
  - [x] Implement the responsive editor workspace with central source/test tabs, file and test lists, independent Live/Test value panels, and Factorio-inspired styling. Actual desktop/mobile visual and input acceptance remains in the browser verification item below.
  - [x] Replace raw-debug-first panels with searchable device/network tables, clear configurations, connector roles, source origins and a shared selected-object inspector; retain raw JSON as an optional detail view.
  - [x] Implement a bounded read-only device/network schematic with recorded endpoints, color-separated junctions, explicit circuit/copper wires, resolved aliases, and no duplicate Entity/Producer nodes.
  - [x] Implement pointer/keyboard selection, continuous pan/zoom/Fit and viewport-based physical blueprint geometry. Actual browser/touch acceptance remains open below.
  - [x] Implement searchable device/network catalogs with exact-owner reveal, all recorded Network participants, and bounded selected-network Live values for the chosen tick. Explicit selection opens Values; detail refresh preserves navigation, and Return activates the Schematic document. Actual browser/touch acceptance remains open below.
  - [x] Navigate from selected devices/networks to recorded original source spans, guarded by exact source/profile/build identity, retaining recorded instance paths and explicitly unavailable origins.
  - [x] Add source-expression navigation groups and exact instance reveal from the current editor selection. These groups are navigation-only and do not collapse schematic topology; browser/touch acceptance remains open.
  - [x] Integrate selected recorded-Network values in the Test inspector with exact run/case identity, recorded tick selection, bounded signal filtering, and explicit empty/Unknown handling; Live values stay separate. Browser/offline/native acceptance remains open.
  - [x] Offer previewed, explicit Apply, and source-guarded Undo for x/y literals in one unique direct `.at` call on the current Live artifact. IAB review exercised source navigation, Preview, Apply, and Undo; variables, expressions, missing calls, shared sites, drag editing, and broader write-back remain open.
  - [x] Make the main schematic follow the accepted native blueprint positions, orientations and wire tuples while retaining native export and `.at` coordinates. The display maps each native tile to a 1.25-unit pitch with a 0.25-unit gap between touching bodies.
  - [x] Add stable, visible connector pins and a scene-wide bounded route pass. The unchanged default fixture renders all 4 native wires, and the four-screen clock fixture renders all 78 with no reported route or foreign-overlap violations. IAB review covered both scenes and a 390×844 Values view; broader device testing and native Factorio acceptance remain open.
  - [x] Move simulation controls, tick history, signal tables and state editing into a wide debugging area below the document; keep selected-object properties compact and reclaim that row on narrow Values screens when no object is selected. IAB review confirmed Values remains available at 390×844.
  - [x] Prepare Actions-based GitHub Pages publication from `apps/web/dist`, gated on the existing CI checks/build/CLI smoke command. Hosted deployment and browser acceptance remain unverified; see [deployment instructions](docs/deployment.md).
  - [ ] Preserve optional source-comment descriptions with same-line/immediately-previous-line attachment, explicit-description precedence, ambiguity handling, privacy controls and verified native export.
  - [ ] Verify blueprint import/confirmation, parameter controls, tests/preview, asynchronous clipboard, stale source/profile/Worker recovery and cached-offline use in real desktop/mobile browsers.
- [ ] Phase 10 — physical placement, wire reach verification, relays, and placement-aware blueprint export.
  - [x] Add bounded compact automatic placement for built-in combinators, preserve explicit positions and known occupied footprints, and complete each circuit Network with deterministic minimum spanning wiring around mandatory physical `bind` edges. Native wire reach verification and relays remain open.
- [ ] Phase 11 — project modules, language services, and execution-environment polish: multi-file TypeScript projects, operator-domain hovers, completions, code actions, semantic tokens, exact native views, mobile editing tools, optional reproducible-build policy, and a fully hardened module sandbox.
  - [ ] Replace the fixed source/test-file roles with a browser-local project of arbitrary named TypeScript files and author-selected circuit/test entrypoints. Local library modules share the same project graph; no filename is inherently special.
  - [ ] Resolve local imports/exports and execute each linked module with stable file-scoped diagnostics and provenance; test modules may import project helpers without requiring a separate language. Preserve one circuit elaboration per build and independent test sessions.
  - [ ] Persist, import, and export complete projects offline, migrating existing per-tab source/test drafts without overwriting them. Keep the module graph compatible with static GitHub Pages hosting and reserve an explicit, versioned import surface for a future bundled standard library.
  - [ ] Verify Each-to-concrete copy-count behavior, constant-row interaction, duplicate multiplicity, conditional subsets, and `pair(red, green)` selections against exported Factorio fixtures; never lower these rows as a sum/reduce.
  - [ ] Decide whether the provisional `input.into(A)` spelling is valid only in final Each-mode after conformance evidence; keep it Decider-output-specific and leave raw `input[A]` legal.
  - [ ] Enable `decider.each-concrete-copy` as a note/hint only after its legal native behavior, explicit-intent spelling, and fixture evidence are complete.

Remaining work covers additional reviewed prototype capabilities, fixture-backed native parameter/formula semantics, broader interactive schematic editing and safe write-back, physical placement validation, multi-file project linking and language services, reproducible builds, and a fully hardened sandbox.

## Documentation

Start with the [documentation index](docs/README.md) for task-oriented navigation
and the distinction between user guides, language reference, and embedding APIs.

- [Getting started](docs/getting-started.md) — install, validate, build, and run the browser workbench.
- [Circuit basics](docs/circuit-basics.md) — complete runnable examples explaining Signals, Networks, hardware, ticks, connections, functions, and loops.
- [Current language reference](docs/language-reference.md) — the exact implemented syntax, diagnostics, and known gaps.
- [Constant API](docs/api/constant.md) — concrete Signal rows with parameter-backed counts, CC/Section weighting, and count normalization.
- [Ownership and multi-network contract](docs/ownership-and-multi-network.md) — affine ownership, borrows, consuming transfer, read-only `pair`, and its acceptance matrix.
- [Native objects, Deciders, and parameters](docs/native-objects-deciders-and-parameters.md) — native-object contracts, semantic domains, and conformance requirements.
- [Prototype environment](docs/prototype-environment.md) — normalized static data, asset loading, and the environment-identity boundary.
- [Prototype tables](docs/api/prototypes.md) — immutable normalized collections, coverage flags, and query limits.
- [Blueprint-to-source import](docs/blueprint-source-import.md) — web and CLI conversion, supported devices, verified preview, and located refusals.
- [Circuit graph metrics](docs/circuit-graph-metrics.md) — resolved NCIR dependencies, DAG depth, feedback SCCs, and unknown-latency propagation.
- [Pinned Factorio API inputs](tools/factorio-api/README.md) — versioned local schemas, hashes, license, reviewed ControlBehavior coverage, and offline regeneration.
- [Prototype evidence and data boundaries](docs/prototype-truth-sources.md) — static-data authority, identity migration, and the boundary between profiles and runtime evidence.
- [Runtime debug index](docs/debug-index.md) — exact lexical scopes, physical Network/Producer mappings, deterministic queries, and current ambiguity boundary.
- [Source-linked schematic editing](docs/source-linked-schematic.md) — current source provenance and the limits of schematic navigation and source write-back.
- [Executable testbench](docs/testbench.md) — the current JavaScript test API, clock, assertions, traces, and browser/CLI behavior.
- [Testbench acceptance](docs/testbench-acceptance.md) — runnable MemoCell/object examples, layered coverage, and the tested simulator boundary.
- [Generic object test adapters](docs/object-test-adapters.md) — stable object identity, connector snapshots, default output injection, and the mock/model policy boundary.
- [Combinator and Entity value policy](docs/producer-materialization-policy.md) — eager combinator output lanes, Network narrowing, and profile-backed Entity identity.
- [Entity pipeline](docs/entity-pipeline.md) — canonical profiles, replay authority, configuration, linked computation, resolved transport, hydration, and native-evidence limits.
- [Diagnostics](docs/diagnostics.md) — compiler/runtime code families and the most common actionable errors.
- [Troubleshooting](docs/troubleshooting.md) — source diagnostics, intent-specific solutions, hardware effects, and current restrictions.
- [Blueprint JSON preview](docs/blueprint-json.md) — generated structure, wiring model, and current limitations.
- [Architecture notes](docs/architecture.md) — package boundaries, lowering decisions, runtime invariants, and implementation status.
- [Direct plan schema](docs/direct-plan-schema.md) — stable elaboration transport, versioning, validation ownership, and dependency direction.
- [Elaboration transform](docs/elaboration-transform.md) — source prepass, hygienic runtime bridge, lexical Producer slots, and AST rewrite boundary.
- [Returned Network ownership](docs/return-ownership.md) — container graph traversal, atomic ownership transfer, aliases, cycles, and double-move rules.
- [Compile-time JavaScript](docs/compile-time-javascript.md) — supported metaprogramming subset and explicit compatibility limits.
- [Security model](docs/security-model.md) — current trusted-source assumption and Worker/CLI isolation limits.

Signal IDs in plans, IR, and blueprint data have structural identity. Source values returned by `Signal(...)` are nevertheless nominal handles registered to the current elaboration session, so an ordinary `{ type, name }` configuration object cannot accidentally enter DSL dispatch. `Signal("chest")` is the same default-item shorthand as `network["chest"]` and produces the internal identity `{ type: "item", name: "chest" }`; blueprint JSON omits that default `item` type. Explicit namespaces use `Signal("virtual", "signal-A")`, while `Signal("virtual", "signal-A", "normal")` also carries quality. The lowercase `signal(...)` helper remains a compatibility alias for internal/runtime code. Supported import-time omission/defaulting cases have bounded compatibility fixtures; see [Blueprint JSON preview](docs/blueprint-json.md) for current coverage and limits.

The source compiler recognizes top-level Signal declarations and Network selections in compact deciders and Arithmetic reads. For example, `IF(input[SIGNAL_A] > 40, input[SIGNAL_A])` tests and copies only signal A; `input[channel] * gain` reads the Signal selected by a `Param.signal` handle. Source operators are the recommended form for ordinary Arithmetic; the exact `Arithmetic({...})` constructor remains supported for precise configuration, imports, and embedding. An explicit output selection has priority, including `.as(SIGNAL)`, `.as(EACH)`, `.as(result)` when `result` is a Signal parameter on an existing Arithmetic output slot, or a concrete destination binding such as `out[RESULT] += left[A] + right[B]`, `.to(out[RESULT])`, or `.to(out, mirror, RESULT)`. Otherwise, if either normalized operand selects Each, output is Each; with no Each operand, the left nonnumeric Signal wins, then the right Signal. A parameterized read may supply the inherited output; `.as(SIGNAL)`, `.as(result)`, or a concrete destination shadows only that output. Bare Networks, pairs, and whole primary Combinator outputs act as Each operands. `.as(EACH)` requires an Each input, and `destination[EACH]` remains unsupported.

The direct runtime milestone is covered by a two-combinator MemoCell integration test. It constructs feedback and fan-out through `network`, `arithmetic`, `decider`, and `attach`, then verifies that the stored signal survives after the external input disappears.

The homepage uses the architecture-defined executable path for every source revision: classify TypeScript, transform DSL-sensitive AST nodes, execute the remaining JavaScript in a persistent time-bounded Web Worker, then elaborate the recorded plan. The Worker keeps compiler assets loaded across edits, retains only the newest queued revision while busy, and is terminated and replaced after a crash or timeout. Functions and compile-time loops are real JavaScript metaprogramming rather than compiler-recognized templates.

CLI, browser, and library source compilation all use the transformed executed-source pipeline. JavaScript control flow and value identity determine which DSL operations are recorded; there is no parallel static source compiler or compatibility fallback.

Nested left-associative circuit arithmetic is lowered structurally. For example, `input * 10 + 5` creates two arithmetic combinators; the first device's eager primary output feeds the second, producing a two-tick waveform. It is never collapsed or reassociated.

Ordinary integer-only subexpressions are evaluated during elaboration. Thus `input * (2 + 3)` emits one physical arithmetic combinator with constant `5`. At the executed circuit boundary, finite safe integers are canonicalized to signed int32 (`4294967295` becomes `-1`); fractions, non-finite numbers, and unsafe integers are rejected.

Arithmetic functions may bind those values to local `const` names before the return expression. JavaScript evaluates those bindings in source order for each call, and numeric-only expressions do not create circuit devices. The homepage example exposes physical producer and tick counts alongside recorded numeric operations.

Local `const` bindings may also hold circuit expressions. They retain the physical Combinator and act as source aliases for its eager primary output Network, so splitting an expression across named statements does not fuse devices or erase tick boundaries. The homepage exposes the friendly alias in its resolved-color chips while retaining the physical identity in the plan inspector.

Multiple arithmetic Network functions can be composed through typed top-level Network declarations. Calls are lowered in source order, returned local results can feed the declared call destination directly, and the resulting cross-function pipeline retains one producer and one synchronous tick per circuit operation.

Lowered graph nodes and attachments carry stable function-call instance paths (for example, `Scale:middle`) for source-aware diagnostics and future nested visualizations.

The compact `IF(condition, output)` source form supports Network, concrete-signal, and wildcard selections; safe-integer constants canonicalized to signed int32; signal-to-signal comparisons; bounded `&&`/`||` groups; and boolean negation. Comparisons are canonicalized before the complete predicate lowers to exactly one decider combinator, retaining one-tick behavior and rejecting invalid native condition/output combinations.

In decider output context, `IF(input > 0, 0x00ff00 * EACH)` is a typed output specification rather than circuit arithmetic. The one decider emits the constant count for every signal that satisfies its `Each` condition; it does not allocate an arithmetic combinator or add a tick. Counts use the same safe-integer-to-int32 configuration boundary; malformed forms are rejected before a circuit is produced.

An existing top-level Network can receive a Combinator output through `output += Scale(input)`. This consumes the next free output lane and unifies it with the declared destination without adding a combinator or tick. `Network += Network`, unknown destinations, and unsupported right-hand values fail explicitly.

The TS-valid multi-destination form `Scale(input).to(output, mirror)` attaches the same physical producer to two logical Networks without merging them. Because a Factorio output connector has one red and one green circuit connector, the color solver constrains these two destinations to opposite colors; incompatible fixed `<R>/<G>` declarations produce a source-aware `RT2010` conflict.

Arithmetic and decider combinators constrain each physical connector independently. Two distinct logical Networks read by one input connector must use opposite colors, just as two destinations on one output connector must; three distinct Networks exceed connector capacity. There is deliberately no equality or inequality relation between a combinator's input and output colors because Factorio exposes separate red and green connectors on both sides. The current source slice demonstrates input inference with a two-argument signal comparison such as `IF(value[SIGNAL_A] > threshold[SIGNAL_A], value[SIGNAL_A])`.

Direct output connection follows the architecture syntax: `out += IF(condition, source)`, `out += when(condition).then(source)`, `out += a + b`, and `to(first, second) += combinator`. Arithmetic, `CC`, `IF`, and `when` create physical Combinators and primary output Networks immediately. The first connection consumes primary, the second sequential connection uses one lazy stable secondary lane, and a third reports `RT2027`. An output never read or connected receives non-fatal `CL2001`; its physical combinator and dangling primary remain in the plan without a synthetic sink. In `to(c, d) += a + b`, `a != b` is an input-side constraint and `c != d` is an output-side constraint; the two sides have separate physical connectors, so `a/c` and `b/d` may reuse red/green.

Typed declarations such as `const sum: Network = a + b` narrow the already-created Combinator to its primary Network facet. The annotation hides physical methods but creates no destination, temporary Network, entity, or tick. Without the annotation, inference retains the precise Combinator handle while all Network read contexts still use primary.

The current constant-combinator form is `CC(count * SIGNAL, ...)`, where every signal is a declared `Signal(...)` value and every count is a finite safe integer canonicalized to signed int32. It immediately creates a `ConstantCombinator`, can be narrowed with `const constants: Network = CC(...)`, connected with `out += CC(...)`, or fanned out with `to(first, second) += CC(...)`. `CC` is a synchronous source device with no input connector and repeats the configured values on every tick.

A Combinator may request an exact blueprint position before or after connecting an output lane: `const placed = (input + 1).at(10.5, -2, 8)` or `out += CC(5 * A).at(0.5, 2.5)`. Coordinates are finite Factorio blueprint coordinates; the optional direction accepts a numeric compile-time constant or TypeScript enum value, must resolve to an integer from 0 through 15, and defaults to `4`. Unplaced devices retain deterministic automatic preview placement.

The main schematic keeps the accepted blueprint projection's native positions, directions, and wire tuples unchanged, then maps them into display space with a 1.25-unit center pitch and 0.25-unit body gap per Factorio tile. Unknown footprints and approximate connector anchors are marked as such. The selected-device Properties panel shows native x/y/direction with a jump to the executed `.at` source call when its span belongs to the current source snapshot. In the current Live artifact, one unique direct `.at` call with literal x/y arguments supports a textual preview, explicit Apply, and guarded Undo; only the two coordinate literals change, while direction is preserved or remains omitted. Shared, stale, inherited, variable, expression, and otherwise unavailable origins remain ineligible. This bounded editor does not provide drag placement or insert missing calls. See [physical schematic and source-linked behavior](docs/source-linked-schematic.md#read-the-physical-schematic).

Direct-plan output lanes and zero-tick Network transfers carry their own source spans into the Elaboration Graph. Physical combinator provenance remains attached to the creating expression, while source aliases and connections retain their independent declaration/operation spans.

`tryElaborateDirectPlan()` exposes runtime plan-validation failures as stable diagnostics with source spans. `RT1xxx` covers descriptor/schema failures, while `RT2xxx` covers runtime ownership, topology, condition, attachment, and wire-color failures. The strict `elaborateDirectPlan()` convenience API throws the same structured diagnostic through `RuntimeDiagnosticError` when exception-style control flow is preferable.

## Requirements

- Node.js 22 or newer
- npm 11 or newer

## Commands

```text
npm install
npm run check
npm run build
npm run cli -- check fixtures/language/scale.ts
npm run dev:web
```

For testing from another device on the local network:

```text
npm run dev --workspace @comblang/web -- --host 0.0.0.0 --port 5173 --strictPort
```

The web build uses relative asset URLs and is kept compatible with GitHub project pages. Responsive desktop and mobile layouts are both release requirements.

The CLI `check` command runs TypeScript parsing, the conservative DSL semantic pass, transformed JavaScript elaboration, and runtime topology/color validation. `factorio-dsl test [--json] source.factorio.ts circuit.test.js` additionally executes the same fresh-session JavaScript tests and structured result model as the browser worker, including assertion/debug details and per-test `comblang-trace` documents. Starting the browser workbench is unnecessary for either path.

## Repository map

```text
apps/cli            Node/CI entry point
apps/web            browser compiler workbench and future IDE shell
packages/shared     IDs, spans, diagnostics, Result
packages/language   TypeScript parser adapter and conservative semantic checker
packages/factorio   version-neutral circuit value primitives
packages/simulator  deterministic snapshot-tick kernel
packages/compiler   circuit IR boundary
packages/runtime    elaboration boundary
packages/layout     neutral layout contracts
packages/renderer   neutral scene contracts
fixtures            parser, language, and conformance fixtures
examples            user-facing DSL examples
docs                getting started, language reference, and implementation notes
```
