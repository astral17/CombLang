# Blueprint schema catalog

`@comblang/prototypes` exports a validated, read-only catalog generated from
the pinned Factorio 2.1.21 API snapshot. It describes the documented
`BlueprintEntity` common fields, all 62 documented entity variants, the 47
variants that declare a `control_behavior` field, their 37 concrete behavior
tables, and the recursive named-schema closure. The built-in loader pins the
catalog to the independently reviewed Factorio 2.1.21 source identity and
checks behavior schemas and variant links before exposing the data.

The catalog is structural data only. Its `documented` status means that the
field or type exists in the pinned API snapshot; it does not grant Entity
construction, connector, callable, simulation, or native-conformance
authority. Implementation and native-evidence statuses are separate fields.
Variant lookup remains exact: a missing variant is not evidence that a provider
prototype exists or that its variant fields are documented. For an actual
provider-owned prototype, the checked fragment resolver combines the common
fields with that exact variant when present, and otherwise returns a
common-only structural schema. This keeps a common-only built-in type usable
without treating a familiar name as provider evidence.

This catalog is different from the prototype database: prototype data records
the concrete names, capabilities, and recipes in a captured Factorio data
environment, while the catalog records the API shape of blueprint JSON. It is
also different from the bounded `{ raw }` Entity escape hatch, which preserves
caller-provided JSON without claiming schema validation or native semantics.

## Checked Entity fragments

`resolveBlueprintEntitySchema(prototype)` accepts the selected provider's actual
prototype record and its `type`, then returns either `documented-variant` or
`documented-common-only`. `validateBlueprintEntityFragment(...)` checks a
partial plain JSON fragment against that result. It supports scalar literals,
arrays, tuples, unions, dictionaries, object fields, and recursive named
references with bounded depth, node, and UTF-8 byte budgets. Compiler-owned
common fields are rejected at their JSON paths. Missing fields are not errors,
and catalog defaults are not materialized by the compiler.

The validation result is one of `valid` (documented shape), `invalid`, or
`unassessed` (a safely uninterpretable scalar family). The latter is deliberately
not a boolean “supported” claim and points callers to `{ raw: ... }`. The
checked source form lowers to the existing bounded raw physical payload after
validation. It carries no schema, catalog, profile, connector, callable,
simulation, or native-conformance authority across Direct Plan, NCIR, Worker,
or persistence boundaries.

Reachable `defines.*` references are explicitly reviewed as either an exact
integer mapping or an integer-domain scalar. The latter checks the `int32` range
and integral representation; it does not validate membership in the native
enumeration. API member names alone do not establish their Blueprint JSON values.

SignalID positions accept ordinary Blueprint data such as `{ name: 'signal-A' }`
or `{ type: 'virtual', name: 'signal-A' }`. The source `Signal(...)` helper is
the ergonomic nominal form; a same-session handle is detached only at a
catalog-declared SignalID position. Foreign nominal handles, invalid field
shapes, accessors, and symbol keys remain rejected without invoking caller
coercion hooks.

Table descriptors may also carry data-only variant metadata. For example,
`SelectorCombinatorParameters` keeps common `operation` in its fields and
records the seven documented operation groups separately. Validation selects the
explicit discriminator value or its documented default; a field from another
group is rejected, while documented values without a group such as
`rocket-capacity` and `stack-size` remain common-only. This records API shape
only and does not add selector computation or native authority.

The computation-bearing exact `Selector({ input, operation, ... })` overload is
separate from this catalog surface. It currently supports only deterministic
`select` and `count`, lowers through the canonical Entity pipeline, and uses the
simulator/model and Blueprint preview boundaries documented in
[Entity pipeline](entity-pipeline.md). The
catalog's checked/raw structural configuration also records
`select.index_comparator` and `quality-select.select_highest_quality`; neither
field adds exact computation. The structural catalog remains available for other
operation groups, and neither surface is native Selector conformance evidence.
The API documents `index_comparator` as optional with default `"="`, and
`select_highest_quality` as optional with default `true`; the catalog records
these defaults but validation does not materialize them or infer their behavior.
The 2.1.21 API also documents optional `read_empty_slots` (default `false`) and
`empty_slots_signal` fields on Container, LogisticContainer, ProxyContainer,
CargoLandingPad, and SpacePlatformHub behaviors, plus optional `read_launched`
(default `false`) and `launched_signal` on RocketSilo. Reactor's
`temperature_signal` is optional in this snapshot. These remain structural
schema facts; exact simulator behavior is unchanged. The documented
ProxyContainer `circuit_connector` array and `Sprite4Way` picture shape are
recorded for a separate future prototype-normalization audit, not implemented
here.

## Schema-family coverage

The generated catalog characterization covers all 62 entity variants and the
complete 116-reference closure. The following matrix records the current
representative checked evidence without treating it as a native Factorio
compatibility claim:

| Family             | Structural catalog coverage                                           | Checked validation evidence                                                         | Raw fallback | Native evidence |
| ------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------ | --------------- |
| Logistics          | Full generated variant/reference graph                                | `logistic-container` request sections and filters                                   | Available    | Not captured    |
| Belts              | Full generated variant/reference graph                                | `transport-belt` network settings and read mode                                     | Available    | Not captured    |
| Displays           | Full generated variant/reference graph                                | `display-panel` text, icon, and nested parameters                                   | Available    | Not captured    |
| Train stops        | Full generated variant/reference graph                                | `train-stop` station, color, limits, and control behavior                           | Available    | Not captured    |
| Filters            | Full generated variant/reference graph                                | `inserter` filter mode, positions, and item filters                                 | Available    | Not captured    |
| Recipes            | Full generated variant/reference graph                                | `assembling-machine` recipe and control behavior                                    | Available    | Not captured    |
| Transport settings | Full generated variant/reference graph                                | `loader` connection type, filter mode, and filters                                  | Available    | Not captured    |
| Labs               | `lab` and `LabBlueprintControlBehavior` reference `ResearchCondition` | `read_contents` and `technology_level_signal` SignalID through source `Entity(...)` | Available    | Not captured    |
| Containers         | Full generated variant/reference graph                                | `container` empty-slot flag and SignalID                                            | Available    | Not captured    |
| Space platforms    | Full generated variant/reference graph                                | `space-platform-hub` empty-slot flag and SignalID                                   | Available    | Not captured    |
| Rocket silos       | Full generated variant/reference graph                                | `rocket-silo` launched flag and SignalID                                            | Available    | Not captured    |
| Reactors           | Full generated variant/reference graph                                | `reactor` fragment with omitted optional temperature Signal                         | Available    | Not captured    |
| Selector           | `SelectorCombinatorParameters` with seven exact groups                | `select`, `count`, `random`, `time`, new fields and operation-group rejection       | Available    | Not captured    |

These representatives are table-driven tests against the generated descriptors,
not a claim that every field is implemented. Known scalar families are checked
by the structural validator; unfamiliar scalar descriptors are reported as
`unassessed` and require the explicit `{ raw: ... }` form. `raw` preserves a
bounded caller payload, but it does not add schema, simulation, or native
authority.

For `entity:lab`, the pinned provider establishes blueprint eligibility and the
documented schema accepts a checked `control_behavior` fragment containing
`read_contents` and `technology_level_signal`. Its conservative fallback profile
still has unknown connector structure, no connectors or features, no default-read
projection, and no callable projection. This is structural JSON evidence only:
the Lab control-behavior catalog marks implementation `unassessed-per-field`
and native evidence `not-captured-by-catalog`. CombLang does not infer Lab
connectors, evaluate research, or claim native Factorio behavior.

## Regeneration

The generator verifies the SHA-256 manifest for the checked-in 2.1.21 runtime
and prototype API fixtures before reading them. It emits the inventory and the
catalog with locale-independent ordering:

```sh
npm run factorio-api:catalog
npm run factorio-api:catalog:check
```

Updating Factorio requires a new versioned fixture directory, a reviewed
change to `control-behavior-review.json`, regenerated output, and the focused
and full checks. The production package consumes only the generated catalog;
it does not import the large API fixture files and does not send the catalog
through compiler Worker messages.
