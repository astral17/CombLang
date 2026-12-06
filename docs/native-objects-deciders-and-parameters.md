# Native objects, Deciders, and blueprint parameters

This document describes the implemented native-object contracts and the
remaining evidence boundaries. Most candidate native-object spellings remain
provisional, while the exact `Constant({ isOn, sections })` and ergonomic
`Section` slices described below are implemented and backed by executable
tests. Captured Factorio 2.1 blueprint fixtures are still required before
claiming native import/export conformance.

Typed-object constructors return separately branded Entity handles, and inferred
declarations preserve that identity. An object is not encoded as a Combinator
merely because it exposes circuit ports. A `Network` context may project one
schema-declared default circuit view without creating hardware; otherwise source
selects an explicit port. See [Combinator and Entity value policy](producer-materialization-policy.md)
for the current value categories and rationale.

## Three semantic times

CombLang must keep three domains separate:

1. TypeScript/JavaScript elaboration time generates topology and configuration.
2. Blueprint placement time resolves native Factorio blueprint parameters and formulas.
3. Circuit runtime evaluates signals, combinators, and synchronous ticks.

A JavaScript number, a placement-time numeric parameter, and a circuit signal count are different values even when the same operator token is used. The operator classifier therefore needs explicit domains rather than a rule that only asks whether either operand is a Network:

```text
CompileTime
BlueprintFormula
CircuitArithmetic
CircuitCondition
TypedDescriptor
Invalid
```

The IDE should eventually expose the chosen domain, physical object count, and
latency in hovers. This is a presentation layer over semantic facts, not
editor-owned inference.

## Native object conditions

Typed Factorio objects may expose native enable/disable conditions. The ergonomic candidate is:

```ts
Inserter({
  enable: IRON_PLATE < 100,
})(storage);
```

Inside an object `enable` field, a bare Signal means that signal on the object's actual shared circuit input. Signal-to-signal and Signal-to-int32 comparisons are native configuration. The accepted comparator set must come from the target Factorio schema.

An object condition is not a general Decider condition tree. If the entity supports only one comparison, this must be rejected rather than silently inserting a Decider and a tick:

```ts
Inserter({
  enable: IRON_PLATE > 0 && IRON_PLATE < 100,
})(storage); // planned error
```

The user can construct the additional combinator explicitly and feed its result to the entity. Likewise, when several object features share one physical circuit connector, they read the same red/green aggregate input; the compiler must not invent feature-specific ports.

Object schemas should leave room for separate circuit and logistic conditions
where Factorio supports them. Exact constructors and schema-derived field
capabilities remain explicit contracts rather than inferred convenience.

## Native Decider completeness

The source language, lower simulator, and blueprint IR represent ordered normal
and else output lists. Compact syntax supports `IF(condition, then, else)`,
`when(condition).then(...).else(...)`, and false-only
`when(condition).else(...)`. The exact `Decider({ condition, outputs,
elseOutputs })` source form is implemented for the current semantic output
vocabulary; it requires trusted canonical Decider authority and uses the
canonical Entity pipeline. Native fixture verification remains future work.

The current exact slice preserves the native surface without hidden hardware:

- ordered normal and else output lists;
- copy-input-count and constant-count modes;
- concrete, `Each`, `Anything`, and `Everything` selectors only in their native contexts;
- independent input network selections where the Factorio schema permits them;
- exactly one physical Decider and one tick for one source Decider configuration;
- preservation of repeated output SignalIDs.

Exact records require only `condition`; `outputs` and `elseOutputs` are
independently optional and may be omitted, `undefined`, or empty. They accept a
single output value or recursively nested plain arrays and records per branch.
Flattening is ordered and preserves duplicates. An empty normal branch is
valid only when the else branch has rows; an empty else branch is canonicalized
away. A row carries branch, dense ordinal, source
boundary, dynamic instance path, and syntax intent through canonical plan/EG/NCIR/
resolved/debug transport. Nested JavaScript mutations before the final
container is supplied do not receive invented provenance.

Repeated outputs are intentional. For example, copying `A` and emitting constant `1` to `A` yields the sum on the destination Network; the compiler must not deduplicate or combine those rows.

### Each conditions with a concrete output Signal

In final native Each-mode, a copy-count row targeting a concrete SignalID is a
per-candidate operation. It redirects every matching candidate's count to that
output Signal; any sum is only the Network aggregation of those separate
contributions. A constant row targeting the same signal also runs once per
matching candidate. This must never be represented as `sum`, `reduce`, row
fusion, or another algebraic simplification, because those abstractions lose
native row multiplicity.

A Factorio 2.1.25 Space Age circuit produced 16 for a single copy row and 32
for a copy with a constant row on a separate input. It produced 84 for two
identical copy rows, 42 for a filtered subset, and 56 for a combined red/green
input whose individual wire totals were 20 and 36. All five results matched
the simulator for that circuit.

The source spelling `input[A]` remains valid. `input.into(A)` is implemented as
explicit intent for a concrete copy-count output in a Decider whose final
condition uses `Each`; without final Each it reports a located error. Both forms
retain the source selection, wire masks, and row multiplicity. The explicit form
accepts a Network or read-only pair and cannot be used as an ordinary value.

Conditions and output arrays may be assembled by arbitrary elaboration-time
JavaScript. Consequently native validity and any clarity detection must run on
the final Decider descriptor after execution; an AST-only check cannot be
authoritative. The current finalizer already rejects an `Each` output without
an `Each` condition and an `Everything` output with an `Each` condition, even
when their rows or conditions were generated dynamically. The implemented
output-row descriptor retains source span, dynamic instance path, ordinal, and
syntax intent (`implicit-concrete-copy`, explicit ergonomic form, or
exact/native). Duplicate rows retain distinct descriptors. Exact constructors
may suppress stylistic advice, but never native correctness validation. The
exact normalizer rejects malformed records and containers atomically before
topology or Entity allocation; the row metadata remains available through the
canonical plan and resolved transport.

An implicit concrete copy in Each-mode is legal, so any readability diagnostic
must be a configurable note/hint rather than an unconditional warning. Its
stable semantic rule ID is provisionally
`decider.each-concrete-copy`. Generated occurrences are grouped once per
Decider/rule with bounded related locations to avoid diagnostic spam. The
diagnostic subsystem requirements are recorded in
[Diagnostics](diagnostics.md#configurable-diagnostics).

`Everything` remains a first-class wildcard rather than compile-time expansion. Feedback patterns may use an O(1) normal update and an O(n) generated initialization list in `.else(...)`. Wildcard behavior for zero-valued signals and feedback bootstrap must be proven against the simulator and reviewed compatibility fixtures before the rotating-state benchmark becomes an acceptance test.

Permanent self-initializing topology is preferred over temporary combinators that are deleted after startup. Entity lifecycle and topology mutation must not be introduced implicitly by a convenience form.

## Constant-combinator sections

The current `CC(5 * A, 7 * B)` form denotes one physical constant combinator with one default section. Factorio 2.1 sections additionally carry an ordered index, optional group, floating-point multiplier, and active state; the whole combinator has a separate `is_on` state.

The ergonomic Section form is:

```ts
const first = 0.5 * Section(1 * A, 2 * B);
const second = 3 * Section({ group: 'backup', active: false }, 1 * C);
const constants = CC(first, second);
```

`Section(...filters)` defaults to active with multiplier `1` and no group.
`Section(options, ...filters)` accepts only the data properties `active` and
`group`. Only `finiteNumber * Section(...)` sets the section multiplier;
`Section(...) * number` is not supported. Raw filters remain the one-section
shorthand. A `CC` call uses either only raw filters or only nominal Sections;
mixing the two forms is rejected instead of guessing which section owns a
filter. Section indices come from source order, and a standalone Section
creates no topology. The former dotted section-helper spelling is not
executable syntax.

The implemented exact form keeps native configuration visible:

```ts
const constants = Constant({
  isOn: true,
  sections: [
    {
      multiplier: 1,
      filters: [5 * A, 7 * B],
    },
  ],
});
```

The implementation retains `active`, `group`, duplicate rows, and non-unit
`multiplier` through the direct plan, canonical circuit, and Blueprint JSON.
The sparse-bus simulator evaluates only active, unit, ungrouped sections and
throws its typed unsupported-configuration error for the rest. The
Known/Unknown value simulator returns a deterministic Unknown origin for those
configurations rather than inventing rounding or group behavior. This is an
implementation boundary, not native Factorio conformance: native multiplier
and group semantics still require exported-blueprint evidence and compatibility
fixtures. Supported convenience and exact forms create one physical
constant-combinator Entity when trusted authority is available and no extra
topology or tick; raw legacy `CC` remains usable without that authority.

## Blueprint parameter values

For source-author signatures, supported fields, complete examples and user-facing
binding/export modes, start with the [Param API reference](api/parameters.md).
The following sections also describe embedding-host capture and replay contracts.

The source language supports an initial, concrete-binding subset of configuration
parameters. A declaration requires a label and a concrete default:

```ts
const item = Param.signal('Item', Signal('item', 'iron-plate'));
const limit = Param.number('Limit', 100);
```

`Param` is reserved. The canonical source-slot matrix is in the
[Param API reference](api/parameters.md#supported-fields). Source supports an
exact Arithmetic configuration's direct numeric operand, derived numeric
expression, readable `Network[SignalParameter]` input or direct Signal output;
source operators can combine the same parameterized reads with numbers. Exact Constant filter Signals/counts and
section multipliers; the right-hand numeric threshold of an exact Decider,
`when`, or `IF` condition; and exact Selector `select.index` (number or Signal)
or `count.output` (Signal). Thresholds may use nested AND/OR conditions.
Parameterized materialized `when`/`IF` requires trusted canonical Decider
authority; ordinary parameter-free `when`/`IF` remains profile-free. Selector
`selectMax` stays concrete; other Selector operations and slots are not
parameterized. Defaults compile once into an ordinary concrete Plan and NCIR.
Parameters are not JavaScript numbers, booleans, or loop bounds.

Derived source expressions use `+`, `-`, `*` and unary `-`. They are consumed
only in exact Arithmetic numeric operands, direct Constant filter counts or
section multipliers, and right-hand numeric Decider thresholds in exact,
fluent, or `IF` forms. This is limited circuit-configuration support, not a
general JavaScript comparison: derived expressions do not produce booleans or
circuit Conditions and cannot be used for control flow, coercion, or output
rows. Unsupported declaration forms report a source diagnostic (`CL1050` for
malformed syntax; `CP1000` for an invalid concrete default or metadata).

### Constant multiplier parameters

A number parameter may appear directly in an exact `Constant` section's
`multiplier`. This complete source example needs the trusted exact-Constant host
profile. Defaults compile to concrete configuration on one physical Constant:

```ts
const A = Signal('virtual', 'signal-A');
const scale = Param.number('Scale', 1);
const amount = Param.number('Amount', 5);
const output = new Network();
output += Constant({
  sections: [
    {
      multiplier: scale,
      filters: [{ signal: A, value: amount }],
    },
  ],
});
```

The unit default emits A = 5 at T1. For the owning host-local `compilation`, the
existing declaration and binding APIs can return a fresh matching concrete pair:

```ts
const declarations = listSourceCompilationParameters(compilation);
const scale = declarations.find(({ label }) => label === 'Scale');
const amount = declarations.find(({ label }) => label === 'Amount');
if (scale === undefined || amount === undefined) throw new Error('Missing declarations');
const bound = bindSourceCompilationCircuit(compilation, [
  { parameter: scale.parameter, value: 0.5 },
  { parameter: amount.parameter, value: 11 },
]);
```

Use `bound.plan` with `bound.resolvedCircuit` for strict replay. Multiplier defaults
and overrides are finite doubles, not int32; counts independently require safe
integers and use their existing signed-int32 normalization. A handle shared by a
multiplier and count must satisfy both slot rules. Binding does not rerun source,
add hardware or mutate the original compilation; section order, flags and groups
are retained. Omitted multiplier still defaults to 1.

The pair above preserves multiplier 0.5 and count 11; it does not promise a rounded
numeric simulation result. Non-unit multipliers retain the existing sparse-bus
`FC1003` unsupported-configuration boundary and Known/Unknown model Unknown origin.
This does not implement Factorio multiplier/group semantics, native substitution
or rounding. `parameter * Section(...)`, symbolic `isOn`/`active`/`group` and
parameter keys remain unsupported. A concrete Signal can be weighted by an
owning number parameter or its supported local numeric expression in either
order inside `CC(...)` or `Section(...)`; this fills the existing Constant
count slot and creates no Arithmetic device. Local numeric
source expressions may occupy exact Arithmetic constant operands, direct
Constant filter-count/multiplier slots, Decider thresholds and constant output
counts, and Selector numeric select indices. The
narrow native formula export described in the Param reference supports
registered expressions in exact Arithmetic constant operands, direct Constant
filter counts, constant-right Decider thresholds, Decider constant output
counts and Selector numeric select indices. Direct recipe ingredient amounts
and registered expressions with amount leaves are supported in those Decider
slots using the shared final-original and `pN_iK` inventory. A formula-mode circuit is limited to linked
Constant/Arithmetic/Decider/Selector producers; derived multiplier formulas
remain unsupported. Formula-only dependencies keep their declaration/original
rows without allocating physical fields, subject to explicit valid variables
and direct-leaf metadata. Native Signal export accepts only linked Constant,
Arithmetic, Selector and Decider producers; handles remain limited to Constant
filter, Arithmetic first/second/output and the two Selector Signal slots. Linked
Decider Signal fields are concrete replacement targets only, not additional source
parameter slots.

Explicit native parameter metadata export rejects symbolic multipliers with
located `CP1002`, even at default 1 or when the same handle is a supported filter
count. A direct number parameter in a Decider constant output row is retained in
native metadata and projected to that exact normal/else row using its effective
original count. A derived Decider output-count expression can be exported with
bounded typed-formula metadata when its dependencies meet the existing variable
and direct-leaf rules. A derived Constant count can be exported with
formula-only dependencies that have valid explicit variables and direct-leaf
metadata; derived multiplier expressions remain unsupported with `CP1002`. A fractional declaration can fail the existing native original-int32 check
first. Ordinary concrete CLI/Worker export retains the default multiplier;
native-export failure is separate from successful compilation. The
[browser parameter controls](blueprint-json.md#optional-worker-local-parameter-binding)
can bind concrete values; they do not enable native multiplier substitution.
Signal parameters cannot be multipliers.

### Arithmetic output Signal parameters

Exact `Arithmetic` accepts a Signal parameter directly in `output`, alongside
the existing direct numeric parameter operands. This complete source program
requires the trusted exact-Arithmetic host profile:

```ts
const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Result', Signal('virtual', 'signal-B'));
const amount = Param.number('Amount', 5);
const output = new Network();
output += Arithmetic({ left: 2, operation: 'add', right: amount, output: channel });
```

The default emits 7 under Signal B after one tick, using one physical Arithmetic
and its linked Entity. A host-local override may change the output SignalID and
numeric operand without adding hardware, Networks, wires or ticks, and without
re-executing source. For the owning `compilation` above, using the existing
`listSourceCompilationParameters` and `bindSourceCompilationCircuit` APIs:

```ts
const declarations = listSourceCompilationParameters(compilation);
const result = declarations.find(({ label }) => label === 'Result');
const amount = declarations.find(({ label }) => label === 'Amount');
if (result === undefined || amount === undefined) throw new Error('Missing declarations');
const bound = bindSourceCompilationCircuit(compilation, [
  { parameter: result.parameter, value: { type: 'item', name: 'iron-plate', quality: 'uncommon' } },
  { parameter: amount.parameter, value: 11 },
]);
```

Strict replay uses `bound.plan` together with `bound.resolvedCircuit`; this pair
emits 13 under the overridden item Signal after one tick. The original compilation
continues to emit 7 under B. A bare Signal parameter remains invalid as a
`left` or `right` operand; use a readable selection such as `input[channel]`.
Derived numeric expressions
formed from owning number parameters and finite numbers are also accepted in
exact `left`/`right` constant slots, using the existing local numeric DAG without
extra hardware or source re-execution. Registered expressions are also accepted
in numeric `index` of a Selector `select` configuration with the same local
binding behavior. Binary `/` and `**` use finite JavaScript-number arithmetic
in this local configuration DAG, not Factorio device arithmetic; intermediate
fractions are allowed, but each final field keeps its integer or finite-double
rule. A zero denominator or non-finite power result fails with a located error.
TypeScript `^` remains XOR; only native formula projection renders `**` as `^`.
Source calls to the original `Math.abs`, `Math.log2`, `Math.sign`, `Math.min`
and `Math.max` functions can add registered call nodes when at least one direct
argument is an owning number parameter or source numeric expression. Symbolic
arity is exact-one for the first three and 2–255 for `min`/`max`; all arguments
must belong to the same finite-number DAG. Calls without a direct symbolic
argument keep ordinary JavaScript behavior. Identity-based capture also means
aliases work, but same-named functions, other Math methods and call/apply/bind
wrappers are not made symbolic. This adds no general-purpose source-call API.
These expressions do not enable Network property keys,
`input + amount`, compact `IF`/`when` outputs, dynamic operations or coercion.
Concrete Signal and `Each` output behavior is unchanged.

This is concrete binding, also available through the
[browser parameter controls](blueprint-json.md#optional-worker-local-parameter-binding),
not native ID replacement. Ordinary export of the original compilation uses
defaults; the browser's concrete bound preview uses its selected values.
Native ID replacement supports exact Arithmetic `first_signal`, `second_signal`
and `output_signal` fields and Selector select-index/count-output Signal slots
alongside direct Constant filter Signal slots; see the next section. A select-index Signal supplies the numeric index
from the input network; it does not name the selected result. A count-output
Signal names the output that receives the count. Worker compilation, simulation
and tests remain usable when a requested native export is outside that supported
slice.

### Arithmetic input Signal parameters

A registered `Param.signal` can select a readable Network for an Arithmetic
`left` or `right` Signal operand. Use the selection form `input[channel]`; the
bare parameter handle does not become a Signal value or circuit operand. Both
the source operator and exact `Arithmetic({...})` constructor use the existing
pending-template and binding path:

```ts
const A = Signal('virtual', 'signal-A');
const channel = Param.signal('Channel');
const gain = Param.number('Gain', 2);
const input = new Network();
const output = new Network();
input += Constant({ sections: [{ filters: [{ signal: channel, value: 10 }] }] });
output += input[channel] * gain;
output += (input[channel] + 1).as(A);
```

Bind `Channel` for each local test case. The first operation inherits its
selected Signal as output; `.as(A)` changes only the second operation's output,
while its input still reads the bound channel. Each operation remains one
physical Arithmetic and keeps the existing tick depth. Pair and Combinator
primary reads retain their current ownership, color and topology rules.

Exact configurations can also parameterize either read side independently:

```ts
output += Arithmetic({
  left: input[A],
  operation: 'subtract',
  right: input[channel],
  output: A,
});
```

Native export projects registered read parameters into the exact
`first_signal`/`second_signal` fields and output parameters into
`output_signal`. Default-free declarations share the existing bounded
`parameter-0` through `parameter-9` pool with Constant and Selector slots. This
is compiler-side placeholder projection; it does not establish Factorio
placement, edit/save/reopen, quality substitution or runtime acceptance.
Decider condition input Signal slots and copied Decider output rows now accept
a selected `Network[parameter]`. Weighted Constant and Decider constant-output
Signal rows also accept a Signal parameter in their Signal slot. Parameterized
destinations, `.as(channel)` on non-Arithmetic values, and a bare Signal
parameter used as a numeric or circuit operand remain unsupported.

### Bounded native Signal parameters

The explicit native parameter exporter supports a Signal declaration when its
default is a concrete item, fluid, or virtual Signal, including non-normal
qualities accepted by the selected provider when it exposes quality
capability, and its handle occupies a Constant filter Signal slot, an exact
Arithmetic `first`, `second` or `output` Signal slot, Selector `select.index`
Signal or Selector `count.output` slot. Default-free handles are also supported
in these direct slots and concrete Decider condition input slots. Weighted
Constant filter rows and Decider constant-output rows also support a Signal
parameter in their Signal slot. For example,
`Param.signal('Material', Signal('iron-plate'))` and
`Param.signal('Coolant', Signal('fluid', 'water', 'normal'))` use the same
bounded projection as a virtual Signal. Its handle must occupy one of those
supported Constant, Arithmetic, Selector, concrete Decider condition input, or
weighted Constant and Decider constant-output Signal slot. Every
physical Entity must be linked to a
producer. The example uses the existing exact Constant and Arithmetic
provisioning capabilities:

```ts
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const material = Param.signal('Material', Signal('iron-plate'));
const coolant = Param.signal('Coolant', Signal('fluid', 'water', 'normal'));
const input = CC(2 * A);
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: channel, value: 5 },
        { signal: Signal('virtual', 'signal-A'), value: 13 },
        { signal: material, value: 7 },
        { signal: Signal('iron-plate'), value: 17 },
        { signal: coolant, value: 11 },
        { signal: Signal('fluid', 'water'), value: 19 },
      ],
    },
  ],
});
output += Arithmetic({ left: input[A], operation: 'add', right: 3, output: channel });
```

Local binding remains nominal: overriding `channel` changes its marked filter
row(s), not an ordinary equal A filter. Native metadata is based on source
identity, so native export replaces every matching item, fluid, or virtual
Signal field in supported Constant, Arithmetic and Selector roles and linked
Decider condition/then/else fields with the allocated first-free
`parameter-0` through `parameter-9` name. Decider targets are exactly
`first_signal`, `second_signal`, `outputs[].signal`, and
`else_outputs[].signal`; wildcard-tagged fields are skipped. This includes Constant
filters, Arithmetic `first_signal`, `second_signal`, and `output_signal`,
Selector `select.index_signal`, Selector `count.count_signal`, and copied
Decider output Signal fields in `outputs[].signal` and `else_outputs[].signal`;
ordinary concrete fields matching a declared default are replaced too. A
matching placeholder omits its original `type`; explicit normal quality and
every other filter/section/arithmetic/entity field remain unchanged.
Metadata records the declaration label and
`quality-condition: { quality: 'normal', comparator: '=' }`. The concrete source
default remains local-only: it is not persisted as a native placement default
and does not restrict the namespace selected when placing the generic ID row.

Existing eligible Constant, Arithmetic, Selector and linked Decider Signal
names across types/qualities reserve placeholder names.
Exhaustion, unused Signal declarations, distinct handles with the same
normalized original, a same-name namespace/quality conflict, virtual
wildcards, bare Signal parameters in output slots and Signal use in another
native slot fail atomically with
located `CP1002`. Other producer families or an unlinked physical Entity also
reject a source compilation that declares a Signal parameter.
Numeric-only exports and ordinary concrete binding are unaffected. The reviewed
input transition is user-supplied Factorio 2.1.21 Space Age evidence with mods
unspecified. The user also supplied the placed export for this one generated
virtual/normal Constant template: both matching rows became virtual signal-B
with counts 5 and 13, while iron-plate and water, the red wire, relative layout
and directions were preserved; parameter metadata was absent after placement.
This is a bounded user-reported Constant observation, not an independently run
game gate; it does not verify Arithmetic input substitution, Selector Signal
substitution or Decider field replacement. Item/fluid placement and selection,
Arithmetic input/output or Selector Signal placement, Decider replacement, parameterized save/reopen, other native quality substitutions or roles, arbitrary
wires, and browser/mobile native placement remain unverified.

### Numeric metadata

`Param.number(label[, default[, metadata]])` accepts an optional plain or
null-prototype data record containing only `variable?: string`, `formula?: string`
and `dependent?: boolean`. This complete example uses both parameters in
supported Constant count slots (with trusted exact-Constant host authority):

```ts
const multiplier = Param.number('Multiplier', 5, { variable: 'x' });
const limit = Param.number('Limit', 111, {
  formula: 'x * 2',
  dependent: true,
});
const device = Constant({
  sections: [
    {
      filters: [
        { signal: Signal('virtual', 'signal-A'), value: multiplier },
        { signal: Signal('virtual', 'signal-B'), value: limit },
      ],
    },
  ],
});
const output = new Network();
output += device;
```

Explicit formula strings are opaque native metadata: whitespace and empty
strings are preserved exactly, as is explicit `dependent: false`. The strings
are not trimmed, parsed, rewritten or evaluated. Unknown references, duplicate
formula references and apparent cycles are preserved, not validated; such
strings may be invalid in Factorio. Separately, typed
Constant/Arithmetic/Decider formula export requires valid unique variable
identifiers for supplied numeric declarations.
Local binding and simulation still use the explicit default (here `5` and `111`)
or a host override, not the formula result. Native metadata export is host-local,
also available through `blueprint export --parameters` in the CLI. This concerns
caller-supplied opaque strings, not the separately supported typed Constant
count/Arithmetic-operand/Decider-threshold formula path. One user-returned final Factorio 2.1.21 placement export for
the generated typed `(x * 2)` case records normal virtual A=9 and B=18 at
Amount=9 ([fixture](../fixtures/blueprint-exchange/factorio-2.1.21/generated-number-formula-placed.txt)).
That bounded observation does not validate caller-supplied strings, other
operators or functions, Arithmetic or Decider formula placement, save/reopen, or
wired layouts; current mods were unspecified and the export has no `wires` field.
No native Decider formula placement evidence is recorded. See
the [typed formula contract](api/parameters.md#bounded-typed-native-numeric-formulas)
for the distinction from Factorio's broader MathExpression grammar.

Empty metadata `{}` normalizes to absence. Present fields with `undefined`, wrong
types, unknown keys, symbols, accessors, non-enumerable fields, arrays, null or
custom inherited prototypes are rejected with `CP1000` and a field path.
Inspection does not execute getters, and registrations snapshot/freeze metadata
under the same node/UTF-8 byte limits as source capture. Later caller mutation
cannot change the declaration. `Param.signal(label, default)` remains a
two-argument declaration and does not support numeric metadata.

In a host-local compilation, `listSourceCompilationParameters(compilation)`
returns declaration labels, defaults, spans, nominal handles and optional numeric
`metadata`. The host may
pass `{ parameter, value }` overrides to
`bindSourceCompilationParameters(compilation, bindings)`, which returns a fresh
concrete NCIR using the exact paired execution. Omitted overrides use the
declared defaults. For callers that need a replayable result,
`bindSourceCompilationCircuit(compilation, bindings)` returns an immutable
`{ plan, resolvedCircuit }` pair with the same concrete values in both artifacts.
The pair is validated by the strict `executeResolvedDirectPlan` replay check;
the default Plan cannot be combined with a separately bound NCIR. Both APIs
bind the exact owning compilation without re-executing source, and repeated
bindings produce independent results. A copied or foreign compilation and
foreign parameter handles are rejected. The original Plan, NCIR, topology, and
physical identities are not mutated. Handles and captured templates are not part of
`SourceCompilationArtifact`; do not serialize or send them across a Worker
boundary. Binding must happen in the host that owns the original compilation.
The bound pair contains only concrete Plan and ResolvedCircuit data; it is not
attached to the default artifact.
The artifact also omits generated JavaScript containing private parameter-capture
calls; the local compilation result retains that diagnostic view. Source receives
an opaque view distinct from the nominal handle exposed by the host API. Reads,
reflection, destructuring, and enumeration of that source view are rejected with
a located diagnostic; valid configuration slots canonicalize it to the original
host handle. Host-side declaration metadata remains available through the
host-local API.

### Descriptor-based local binding

Hosts that need declaration IDs instead of nominal parameter handles can create a
local binding session from the exact successful compilation. IDs follow declaration
order and belong only to that session; the descriptor list is detached immutable
data. Each bind is a full snapshot against the original defaults, and omitting the
overrides resets all declarations. Binding reuses the captured templates and does
not rerun source or evaluate formula metadata:

```ts
const session = createSourceParameterBindingSession(compilation);
const amount = session.parameters.find(({ label }) => label === 'Amount');
if (amount === undefined) throw new Error('Missing Amount declaration');
const bound = session.bind([{ id: amount.id, value: 11 }]);
// Replay this matching pair together; binding does not compile or execute source again.
executeResolvedDirectPlan(bound.plan, bound.resolvedCircuit);
```

This is a host-only local API; its IDs are not portable between compilations.
The [CLI listing/export and browser parameter controls](blueprint-json.md#source-export-cli)
expose the same adapter through their respective interfaces, without transporting
nominal handles or export authority. Use both fields of the returned pair for
strict replay; the original compilation remains unchanged.
An unused declaration can remain at its default without adding hardware. An explicit
override for an unused declaration retains the existing `CP1001` binding error;
the session does not silently discard it.

For an internal host-only native export, the same source-compilation module
provides `exportSourceCompilationNativeBlueprint(compilation, options)`.
It returns an immutable, validated `NativeBlueprintFcir` for the existing
`emitNativeBlueprintJson` emitter. Options use the existing
`NativeBlueprintProjectionOptions`: an explicit `label` and positive
`maxDeciderConditionRows`. This entry point accepts only the exact owning
compilation with captured declarations and a successfully lowered circuit;
copied results and detached transport artifacts have no export authority.
Missing capture or circuit reports `TypeError`, as in the concrete binding APIs.
Export performs one default binding and normal native projection, without
executing source again or changing the original concrete artifacts.

Direct number declarations in this export subset may occupy an exact Constant
filter count, Arithmetic constant operand (`left` or `right`), Selector
`select` numeric index, or Decider constant-right comparison threshold in exact
`Decider`, `when`, or `IF`, including leaves of nested AND/OR conditions.
Registered expressions have a separate bounded native-formula contract for
exact Arithmetic constant operands, direct Constant filter counts,
constant-right Decider thresholds, Decider constant output counts and numeric
Selector select indices. Recipe ingredient amount leaves are also supported in
the Decider numeric slots and render through the owning Signal parameter and
actual ingredient index. Number dependencies must be owned declarations with
an explicit valid variable and no formula/dependent metadata; their original
row is retained even when that value has no direct physical use. Truly unreferenced declarations
remain unsupported. Its internal numeric DAG also projects registered calls to
`abs(...)`, `log2(...)`, `sign(...)`, `min(...)` and `max(...)` in those same
eligible formula slots. These are structural strings only; Factorio parsing,
evaluation and placement of function formulas are not verified. Formula mode
accepts only linked Constant, Arithmetic, Decider and Selector producers,
while native Signal export accepts linked Constant, Arithmetic, Selector and
Decider producers with handles limited to Constant filter, Arithmetic
first/second/output, the two Selector Signal slots, concrete Decider
condition input slots, and copied Decider output Signal slots. Decider condition and
copied output fields can hold the declared handle;
other matching concrete Decider fields remain native replacement targets.
A Signal declaration's explicit default is also its
native original and must be an integer
in [-2147483648, 2147483647]; it is not
wrapped, rounded or allocated automatically. A zero count remains an explicit
filter, and the native original string is `"0"`, including for a default of
`-0`. Each nominal handle produces one `{ type: 'number', number: String(original),
name: label }` row plus only the present validated `variable`, `formula`, and
`dependent` fields, in declaration order, even when reused in several filters or
devices. Labels need not be unique. Distinct handles with the same original
are rejected at the second declaration, with a reference to the first.

For valid captured compilations, unsupported declarations or uses fail
atomically with `CP1002`, a declaration or device-call source span, and a
semantic path. Unused parameters, bare Signal values in Decider output rows,
unsupported Selector slots, and
symbolic multipliers remain outside this subset and fail with `CP1002` even
when their local results are constant-equivalent. A marked Selector numeric formula is authenticated at
the exact `select.index` slot and must survive projection unchanged in
`index_constant`, not `index_signal`. Selector native formula placement remains
unverified. A marked Decider threshold is tracked by its
exact comparison-leaf path in the authenticated capture and concrete producer.
The existing bounded native condition expansion identifies every emitted row of
that leaf, including duplicated rows; each must retain the declared original.
This is not matching parameter occurrences by equal numeric values.
Existing concrete source binding remains
separate. Direct source parameter multipliers support local finite-double binding,
but remain unsupported by native metadata export. The registered DAG is internal
host state; supported source expressions use existing TypeScript operators only
in the reviewed configuration slots, not a new general-purpose expression API.
Plain unparameterized devices, including compound Deciders and Signal-index
Selectors, and concrete section multipliers remain allowed. Concrete Decider
then/else outputs, comparators, input lanes and wildcard conditions are preserved.
The exporter verifies each marked count, operand, index or threshold survives normal projection unchanged;
it does not add filters, devices or topology to make an original present.

Local binding is nominal: independently declared handles can be overridden
independently. Native parameter metadata instead names original values.
Ordinary literals equal to a parameter original are allowed and remain
unchanged in the generated document, but native original-value substitution
may replace those literals too. This exporter does not promise their nominal
independence in Factorio, infer replacement scope from every JSON number, or
claim verified native placement behavior.

The CLI `blueprint export --parameters` exposes this host-local native metadata
export; the compiler Worker can request the same document via opt-in
`blueprintExport: { parameters: true }` result data. Worker-local capture/authority
is not transported, and export diagnostics are separate from successful concrete
compilation. Ordinary CLI export and default web preview/copy emit concrete
configuration. The web blueprint panel's **Include parameters** checkbox
opts into that Worker document; export failures disable copy without invalidating
successful concrete simulation or tests. The checkbox defaults off and is not
persisted. It does not change source/test drafts or provide overrides.
See [source export CLI](blueprint-json.md#source-export-cli) for prototype selection
and file/stdout conventions. Existing parameter-free export bytes are
unchanged. This native-export subset preserves explicit numeric formula
strings, supports bounded typed formulas in exact Arithmetic constant operands,
direct Constant count slots, constant-right Decider thresholds, Decider output
counts and numeric Selector select indices, and supports bounded Signal placeholders in Constant
filters, exact Arithmetic first/second/output and Selector select-index/count-output slots.
It does not add a general native-parameter index syntax, recipe/property
dependencies, other Signal slots or multiplier substitution.
Concrete Worker binding and the parameter controls are
separate implemented features; they do not enable those native semantics. See
[optional Worker result export](blueprint-json.md#optional-worker-result-export)
and [concrete Worker binding](blueprint-json.md#optional-worker-local-parameter-binding)
for their request/result contracts. Simulation remains concrete; native placement, substitution and
formula evaluation require independent Factorio evidence.

Known limitation: this is a source-language feature, not a hardened sandbox.
JavaScript truthiness (`Boolean(parameter)` and `!!parameter`) cannot be trapped
by the opaque view, and arbitrary native callbacks may observe object identity.
Existing control-flow and arbitrary-call guards remain in place but do not
establish general parameter-flow safety. Ordinary non-parameter objects retain
their normal JavaScript property behavior.

## Dependencies and formulas

An internal host-local numeric-expression DAG covers finite literals, registered
number-parameter references, unary negation, binary addition, subtraction,
multiplication, division and exponentiation, and registered calls to `abs`,
`log2`, `sign`, `min` and `max`, with bounded construction and a pure
default/binding evaluator. Calls are host-created DAG nodes only; this does not
enable source `Math.*` calls on opaque parameter views. Parameter-free
`Math.*` remains ordinary JavaScript, with no spelling-based source rewrite.
Source `**` uses finite JavaScript-number semantics, distinct from Factorio
device arithmetic. The private native renderer maps `**` to `^` with explicit
grouping and renders the registered calls structurally, but neither spelling
establishes native game acceptance, evaluation or placement semantics.
Its finite decimal/scientific literal operands use shortest round-trip decimal
text, omitting a positive exponent plus sign (for example, `1e+21` becomes
`1e21`). The raw evaluated formula default must still be signed int32, and this
does not widen declared numeric originals or local integer destinations. This is
a bounded structural spelling rule, not complete MathExpression grammar or
native Factorio evidence. The same evidence boundary applies to the new
function-call spellings.
The reviewed host-local integration is limited to Arithmetic constant operand
values, Decider `condition.compare.right` thresholds and `mode: 'constant'`
output values in both normal and else output lists, Constant section multipliers
and filter counts, and numeric indices in Selector `select` configurations. A
shared expression may occupy a threshold and
multiple ordered output rows; binding evaluates it to concrete values without
coalescing duplicate rows. Arithmetic/Decider results and filter-count
expressions and Selector indices require a safe integer before the existing int32 normalization; a
Constant multiplier is only required to be finite and remains a double in
concrete configuration. Local binding does not floor or clamp intermediate
values; non-finite results are rejected, and negative-base fractional powers
therefore fail. These host-local rules do not imply simulator support for
non-unit multipliers or native Formula behavior.

Explicit native `variable`, `formula` and `dependent` metadata is preserved by
the numeric declarations described above, separately from the internal typed DAG.
It does not create or validate recipe/property dependency nodes, assign native
parameter indices or evaluate cycles. Recipe ingredients/products and parameter
properties remain future dependency work. Raw native formula strings are not
required to be an AST and are never treated as host DAGs.

## Conformance boundary

The serializer is not considered correct from prose documentation alone. It
needs small checked-in exported-blueprint fixtures covering at least:

- signal and numeric parameters;
- reuse of one parameter in several fields;
- recipe, entity, quality, ingredient, and product dependencies;
- numeric formulas and parameter properties;
- Constant, Arithmetic, Decider, object condition, filter, and recipe fields;
- omission/defaulting rules for SignalIDs;
- encode/decode and semantic round trips.

The workflow is `Factorio export -> decoded normalized JSON -> golden fixture -> codec -> round-trip test`. Until those fixtures exist, exact native field names and serialization shapes remain open.

## Cross-cutting invariants

No convenience syntax may hide a physical Entity, change tick latency, clone a
reused Producer, deduplicate native output rows, or turn placement-time
parameters into runtime signals.
