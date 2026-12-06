# Current language reference

This document describes the current source compiler, ownership/multi-network runtime, Entity configuration, and prototype-provider access. The simulator testbench has its own reference. Entity authority remains profile-specific: structural configuration can be schema-checked without implying connector, callable, computation, or native-game behavior. The language intentionally supports a bounded subset of TypeScript-shaped source.

Each compilation elaborates one self-contained source file synchronously. Static or dynamic imports, exports, `import.meta`, `async` functions/arrows/methods, `await`, and `for await…of` report `CL1036` before execution. The executable envelope independently blocks async syntax if semantic preflight is bypassed, so a delayed microtask cannot mutate an already finalized circuit plan. Multi-file linking is unsupported. This language boundary is separate from the fully hardened sandbox, which is also not implemented.

## Signals

One argument creates the same default item Signal used by a name-only Network selection. Two or three arguments provide an explicit Factorio namespace and optional quality:

```ts
const CHEST = Signal('chest');
const A = Signal('virtual', 'signal-A');
const IRON = Signal('item', 'iron-plate');
const QUALITY_A = Signal('virtual', 'signal-A', 'legendary');
```

`Signal("chest")` normalizes internally to `{ type: "item", name: "chest" }`. Factorio blueprint JSON omits the default item `type`, so the exported field contains only `name`. The optional third string carries Factorio quality. Literal non-string arguments are rejected by the semantic checker; dynamic arguments are accepted until elaboration and then validated from their executed values.

The reserved read-only `prototypes` value mirrors the supported subset of
Factorio's `LuaPrototypes` tables when a Prototype DB is explicitly injected
into the compilation environment. For example,
`prototypes.item['iron-plate']` and
`prototypes.virtual_signal['signal-A']` return normalized immutable prototype
records. `prototypes` cannot be shadowed by a user declaration. A source file
that reads it without an active Prototype DB receives `EX1004`; current
CLI project profiles and `--prototypes`, plus browser-local JSON selection, provide
that environment. The browser also offers the integrity-checked bundled first-run
profile.

The reserved read-only `defines` value currently exposes only
`defines.wire_connector_id`, with the six circuit and three copper selector
names and numeric IDs documented in the [Entity API](api/entity.md#connections-and-readable-projections).
The namespace is deeply frozen. It does not imply that every native endpoint is
available on every Entity; each selector is checked against that Entity's
trusted profile. `Entity.port(...)` values are opaque session-owned physical
endpoints. `Entity.bind(selector, port)` emits a physical circuit or copper edge;
it never attaches a Network or creates a Signal model. Attach circuit devices to
Networks through the ordinary callable Entity/Combinator DSL. Other `defines`
categories are not exposed.

The source value returned by `Signal(...)` is a nominal handle registered to the current elaboration session. A plain JavaScript object with `type` and `name` fields remains an ordinary object and is not accepted as a Signal operand or Network selection. Once a valid handle enters a direct plan, its identity is serialized as the structural `{ type, name, quality? }` Signal ID used by IR, simulation, and blueprint JSON. Name-only `network["chest"]` remains an explicit shorthand and does not require constructing a handle first.

Source Signal handles can also become ordinary JavaScript computed-property keys:

```ts
const A = Signal('virtual', 'signal/A');
const counts = { [A]: 5 };
// The actual key is: virtual/signal%2FA
```

The external key is a canonical `SignalRef`: a bare encoded name is an item
shorthand, `type/name` names a namespace, and `type/name/quality` carries a
non-normal quality. `String(A)` returns that key, while numeric/default
coercion is rejected. Omitted quality and explicit `normal` are the same
Factorio Signal identity, every Signal namespace is accepted, and
malformed/noncanonical percent encoding is rejected. This external format does
not replace the internal `signalKey` used by circuit buses.

Only source-created nominal handles have this coercion. The public structural
`Signal(...)` helper in `@comblang/factorio` still returns an ordinary frozen
object, and `Signal('virtual/signal-A')` still means an item with that literal
name. The canonical `SignalRef` form is accepted by `CC` dictionaries; an
ordinary bare string key remains item shorthand.

## Provider- and host-bound Entities

The current public Entity surface is intentionally small. When a built-in or
imported provider is selected, the Worker/CLI derives a trusted replay context
and a conservative profile only for each prototype whose normalized
`blueprintEligible` fact is explicitly true. Unless the provider also carries a
reviewed normalized connector-topology fact, this profile has unknown topology:

```ts
// In a host embedding with a matching reviewed connector profile:
const first = Entity('reviewed-callable-machine');
const second = Entity('reviewed-callable-machine');
const input = new Network<R>();
first(input);
second(input);
first.bind('circuit_red', second.port('circuit_red'));
```

Unknown-topology profiles support `Entity(...)` construction and `.at(...)`
placement. They have no connectors, call authority, configuration rules or
native behavior. The bundled provider carries a normalized `single-shared` fact
for complete records in the reviewed families listed in the
[Entity connector matrix](api/entity.md#connections-and-readable-projections).
Such a record receives one bidirectional red/green connector profile and supports
the single-argument call below. Records without that fact still have no call
authority; other profiles need matching reviewed authority for `port`, `bind`, or
fixed-lane callable behavior. An omitted
`blueprintEligible` fact in legacy normalized input is unknown and does not
authorize construction.

The two-argument configuration has three disjoint forms:

1. a schema-checked `BlueprintEntity` fragment, whose fields are the catalog's
   common fields plus the exact variant selected by the provider prototype's
   actual `type`;
2. the bounded untyped `{ raw }` escape hatch; or
3. the reviewed-profile `{ rule, lanes, condition: NativeCondition(...) }`
   configuration.

The ergonomic schema-checked form is data-only and partial: omitted fields are
left to Factorio defaults, and explicit `false`, `0`, and empty arrays/objects
are preserved. A provider-known prototype whose API type has no variant entry
still accepts the common-only fragment; a missing variant does not by itself
make the actual Entity invalid. Schema-valid means only “matches the documented
shape”, not “verified by Factorio”, “native-compatible”, or “simulated”.

```ts
const signal = Signal('virtual', 'signal-A');
const machine = Entity('assembling-machine-3', {
  recipe: 'iron-gear-wheel',
  recipe_quality: 'normal',
  control_behavior: {
    read_contents: false,
    working_signal: signal,
  },
}).at(10, 12, 0);
```

At a catalog-declared SignalID position, a plain Blueprint SignalID object is
valid structural data, including `{ name: 'signal-A' }` with an omitted `type`.
`Signal(...)` is the ergonomic nominal spelling: a same-session source handle is
detached to ordinary Blueprint data at that position. A nominal handle from a
different execution session is rejected, while invalid SignalID fields,
accessors, and symbols are still rejected by validation. Compiler-owned identity,
placement, and topology fields remain unavailable to the fragment. A documented scalar
family that the validator cannot safely interpret returns an “unassessed”
diagnostic and suggests `{ raw }`; it is not treated as invalid.

For an untyped native configuration escape hatch, use exactly one `raw` field:

```ts
const machine = Entity('assembling-machine-3', {
  raw: {
    recipe: 'iron-gear-wheel',
    control_behavior: { read_contents: true },
  },
});
```

`raw` must be a plain JSON object. The runtime copies and freezes it with bounds
of 32 levels, 4096 nodes, and 262144 UTF-8 bytes. Accessors, symbols, cycles,
non-finite numbers, root arrays, and scalar roots are rejected. The outer
configuration cannot mix `raw` with either checked fragment fields or the typed
`rule`/`lanes`/`condition` form.
Compiler-owned BlueprintEntity fields (`entity_id`, `entity_number`, `name`,
`prototype`, `position`, `placement`, `direction`, `connections`, `connectors`,
and `wires`) are rejected. Other fields are preserved for blueprint preview,
but are not checked against Factorio and do not add connectors, call authority,
or simulation behavior; Entity objects remain inert/Unknown.

Typed configuration is profile-defined: the selected trusted profile must declare
the rule and admit its lanes. The compiler does not infer a rule or physical
connector from an Entity's prototype name or apparent circuit behavior.

`NativeCondition(signal, comparator, constant)` requires a concrete current
session Signal, a comparator from `> < = >= <= !=`, and a finite safe integer;
the constant is canonicalized to signed int32. The returned value is a nominal
configuration handle, not a circuit `Condition`, Network, Producer, boolean,
or forgeable data record. A profile may map the comparison to a native field;
that configuration remains one physical Entity and adds no Decider combinator
or simulation tick. This API contract alone does not establish native Factorio
compatibility.

`Entity(prototype)` accepts one or two arguments: a short prototype name (the
preferred spelling), its internal canonical key, or the same object identity
returned by the selected `prototypes.entity` table, optionally followed by the
public configuration object shown above. The selected provider resolves that
prototype to one trusted fallback or reviewed profile before allocating a
nominal physical Entity. `Entity` is
reserved and only a direct identifier call has this meaning; ordinary object
members such as `object.Entity`, `object.port`, and `object.bind` remain native
JavaScript operations.

`Lamp(prototype, configuration?)` is the structural lamp-family facade. It
accepts the same short name, canonical key, or exact provider record and the
same checked, `{ raw }`, or profile-owned typed configuration forms as
`Entity`. The resolved provider record must have actual type `lamp`; the call
then delegates to the generic Entity construction path and returns the same
nominal Entity value. There is no implicit `small-lamp` default, connector or
call projection, convenience translation, extra physical record, Producer,
Network, or tick. Checked schema support and synthetic fixtures are not native
Factorio behavior evidence.

`Roboport(prototype, configuration?)` is the corresponding structural
roboport-family facade. It accepts the same prototype and configuration forms,
requires actual provider type `roboport`, delegates to generic Entity
construction, and returns one nominal Entity value backed by one physical
record. It does not infer the vanilla `roboport`, expose readback or output
Networks, invent connectors or callable behavior, translate convenience fields,
or establish native Factorio behavior.

`Constant(prototype, configuration?)` is the corresponding structural facade for
provider prototypes whose actual type is `constant-combinator`. It accepts the
same prototype and configuration forms, delegates to generic Entity
construction, and returns one nominal Entity backed by one physical record. It
does not become a readable Network or Combinator, infer an output connector or
call projection, emit signals, or add a simulator device. The executable
`CC(...)` constructor and exact `Constant({ isOn, sections })` constructor are
the computation-bearing Constant views. In a trusted provider context they
share one physical constant-combinator Entity representation; the structural
overload remains an Entity and does not gain producer operations.

`Selector(prototype, configuration?)` is the structural selector-combinator
facade. It accepts the same short name, canonical key, or exact provider record
and checked or `{ raw }` configuration forms as `Entity`, requires actual
provider type `selector-combinator`, and delegates to the generic Entity path:

```ts
const selector = Selector('selector-combinator', {
  control_behavior: {
    operation: 'select',
    select_max: true,
    index_constant: 0,
  },
}).at(4, 2);
```

The catalog validator selects only the fields for the explicit `operation`, or
the documented `select` default when it is omitted; group-less documented
operations accept common fields only. This is a structural checked-configuration
surface: it creates one inert Entity and does not create a Producer, Network,
connector, call projection, simulator device, or native-conformance claim. A
computation-bearing `Selector({ ... })` constructor is a separate exact
overload and returns a `SelectorCombinator`. When an Entity context or prototype
resolver is supplied, it requires trusted canonical `entity:selector-combinator`
authority. Without either provider context, exact select/count also work as
profile-free computation, without a linked Entity:

```ts
const selected: SelectorCombinator = Selector({
  input: pair(red, green),
  operation: 'select',
  selectMax: false,
  index: 0,
});
const counted: SelectorCombinator = Selector({
  input,
  operation: 'count',
  output: Signal('virtual', 'signal-A'),
});
```

Exact `select` accepts a readable Network or pair input, defaults `selectMax` to
`true` and `index` to signed int32 `0`, and also accepts a current-session
nominal Signal as the dynamic index. Exact `count` requires a current-session
nominal output Signal. Records are operation-specific and data-only; unknown,
mixed, accessor, symbol, cyclic, and sparse fields fail before topology or
physical state is committed. `.at(...)`, `.to(...)`, `Network +=`, aliases,
functions, loops, and concrete `SelectorCombinator` annotations retain one
physical Producer identity per constructor call.

The [Param API](api/parameters.md) also permits `Param.number(...)` or
`Param.signal(...)` directly in `select.index`, and `Param.signal(...)` directly
in `count.output`. A number parameter may omit its default for bounded
source-wide allocation; a Signal parameter still requires its concrete default.
The default Selector configuration remains concrete, and host-local binding
changes the paired Selector Producer and Entity without re-executing source or
changing topology. This does not parameterize `selectMax` or by itself add
native Factorio parameter fields.

Numeric declarations also accept `Param.number(label[, default[, metadata]])`, with
only `variable?: string`, `formula?: string` and `dependent?: boolean` in an
optional plain/null-prototype enumerable data record. The third argument is
evaluated once, after the label and default. Metadata is validated, snapshotted
and frozen; `{}` is absence, explicit false/empty strings survive, and present
undefined, accessors, symbols, wrong types and unknown fields report `CP1000`.
`Param.signal` remains exactly two arguments. Source parameter views expose no
metadata properties or reflection; the owning host can list numeric `metadata`.

Owning number parameters may also form opaque local expressions with finite
numbers via binary `+`, `-`, `*`, `/`, `**`, unary `-`, and the registered Math
functions listed in the [Param API](api/parameters.md). A derived expression is consumed
by an exact Arithmetic numeric `left` or `right` slot, as the numeric operand of
a physical source Arithmetic operator paired with one readable circuit operand,
a direct Constant filter count, a Constant section multiplier, the right-hand
numeric threshold of an exact Decider, `when`, or `IF` condition (including
nested AND/OR conditions), or a constant Decider output count paired with a
concrete Signal or unqualified `Each`, `Anything`, or `Everything` token. It is
evaluated by the registered host DAG during default compilation and binding;
the physical operator then receives that value as its constant input and adds
one device. Direct parameter slots and direct-number circuit comparisons are
also supported in those threshold forms. This is circuit configuration, not an
ordinary JavaScript comparison: derived expressions do not produce booleans,
circuit Conditions or native formula strings. Negated
parameterized conditions remain unsupported; materialized parameterized `when`
and `IF` require trusted canonical Decider authority, while parameter-free
forms remain profile-free. See the [Param API](api/parameters.md#supported-fields)
and [Decider threshold reference](api/decider.md#parameterized-thresholds).

Native formula strings are opaque, distinct from internal host numeric DAGs.
Local binding/simulation use explicit defaults or host overrides, never formulas.
Host-only numeric export adds the present validated metadata to the existing
default/original number rows without changing topology or re-executing source.
Unknown references, duplicate variables and apparent cycles are not checked and
may be invalid in Factorio. Native evaluation, replacement and placement validity
remain unverified. See [numeric metadata and complete example](native-objects-deciders-and-parameters.md#numeric-metadata).

Exact `random`, `quality`, `rocket-capacity`, `stack-size`, and `time` remain
unsupported operation values. Use the structural checked/raw Entity overload
for those native-shaped configurations; it remains inert and does not acquire
Producer or simulator semantics. The exact select/count simulator and readable
Blueprint output are deterministic CombLang model/preview surfaces, not native
Factorio conformance. See [Entity pipeline](entity-pipeline.md).

For a provider-backed prototype with normalized `single-shared` topology, the
ordinary call form keeps Network identity and direction logical until the
existing color solver selects the shared red/green lane:

```ts
const input = new Network();
const second = new Network();
const machine = Entity('assembling-machine-3');
const result = machine(input, second);
input += result;
second += result;
```

This creates one physical Entity. The authorized shared connector accepts one or
more readable Networks in that call; repeated aliases of the same resolved
Network are idempotent, and capacity is two distinct resolved Networks after
transfers. Distinct Networks use opposite wire colors; outputs may reuse either
input while preserving both roles. No `.bind` call, hidden combinator, or fixed
profile-wide read projection is added. This does not simulate crafting, recipes,
or machine output. Fixed callable profiles retain their one-argument contract.

### Reading a shared Entity output

After one successful call, a shared-call Entity is readable through arithmetic,
concrete Signal selection, a typed `Network` initializer, or a readonly
`Network` parameter. A single recorded output is reused. If there is no output
and exactly one distinct input after `.take` transfers, the first read creates
one ordinary uncolored output Network on the same connector. The color solver
places it opposite the input. This does not convert the input into an output.

```ts
const input = new Network();
const machine = Entity('iron-chest');
machine(input);
const output: Network = machine;
const doubled = machine[Signal('virtual', 'signal-A')] * 2;
```

Two distinct outputs, no attachments, or multiple distinct inputs with no
output make the read ambiguous and report `RT2032` at the expression. The error
includes the attachment locations. For example, this read is refused:

```ts
const first = new Network();
const second = new Network();
const machine = Entity('iron-chest');
machine(first, second);
const invalid = machine * 2; // RT2032
```

One explicit same-Network input/output remains readable as its declared output.
Repeated input aliases count once, and connected inputs that were transferred
through `.take` are resolved by their current electrical identity. Consumed
source aliases remain invalid. A later distinct output still counts toward the
connector's two-wire capacity. Unknown profiles and never-connected shared
Entities do not gain an implicit read; profiles without `single-shared` keep
their existing declared `defaultReadProjection` behavior.

`machine.port(endpoint)` selects an exact native circuit endpoint by supported
name or numeric ID and returns an opaque physical endpoint. `machine.bind(endpoint,
port)` records an undirected physical circuit edge. The port must come from a
session-owned `.port(...)` call; a Network argument or third role argument is
rejected. Both contacts must also attach through ordinary DSL operations to the
same resolved Network and color by finalization. `.bind` never joins Networks,
changes colors, or reserves a contact: automatic minimum-spanning wires may use
either contact too. Circuit endpoint aliases with the same numeric ID select the
same physical contact. Copper ports use this same endpoint-to-endpoint form but
remain explicit and independent of Signal Networks. `entity.at(x, y, direction?)`
accepts finite
numeric coordinates and an integer direction from `0` through `15`, mutates
the existing physical record, and returns the same live Entity view. Fixed-lane
host profiles may declare an explicit input/output `callProjection`:

```ts
const input = new Network();
const output = new Network();
output += Entity('reviewed-callable-machine')(input);
```

The call accepts exactly one readable Network argument, including a
Combinator's readable primary output, binds it to the declared input endpoint,
and returns the same live Entity handle. `Network += entity` binds the declared
output endpoint, so the inline form creates one physical Entity and no hidden
Producer, Network, or tick. Only one successful call is allowed per physical
Entity, including through aliases and returned views. A second call reports
`RT2030` at that invocation, related to the first, even with identical input.
A failed first call leaves its allowance available and rolls back call binding
changes, not JavaScript argument evaluation. Reuse the returned handle for
outputs. Explicit identical `.bind` and same-output attachment remain idempotent;
a compatible manual input binding does not consume the call allowance. Conflicts,
stale handles, profiles without either callable authority, and invalid destinations are
source-aware errors. Ordinary objects and structural lookalikes keep normal
JavaScript call behavior. Native import/export conformance remains separate
from the implemented structural and simulator contracts.

The browser Worker request transports only replay identity metadata. Source
Entity authority is available only when a host adapter resolves the detached
transport to a matching `TrustedEntityReplayContext` and prototype resolver;
transport-only compilation cannot construct an Entity.

## Networks and colors

```ts
const automatic = new Network();
const red = new Network<R>();
const green = new Network<G>();
```

`R` and `G` are hard wire-color requirements. Networks without a fixed color are assigned deterministically by the topology solver. Two distinct logical Networks used on the same physical connector must receive opposite colors; three distinct Networks on one connector are invalid.

An explicit `Network` assertion or annotation narrows a Combinator to its exact primary output Network:

```ts
const producer = input + 1;
const primary: Network = producer;
const alsoPrimary = producer as Network;
```

This creates no hardware and does not expose Combinator attachment methods. It also never falls back to the secondary output lane. Use `Move<Network>` when a function should acquire the next available Combinator output lane.

To unite one or more owned inputs without hardware, use the reserved `join` helper:

```ts
const merged = join(first, second);
const fromArray = join(...networks);
```

`join` returns a new owned Network and records zero-tick transfers only. Combinator inputs acquire primary and then a lazily created secondary lane; a third occurrence is `RT2028`. The complete operation is failure-atomic, including fixed-color validation and secondary-lane creation. `Readonly`/`Ref` values, `pair(...)`, selections, duplicate exact Networks, and empty calls are invalid.

## Network selections

A bare Network means native `Each` in supported arithmetic and decider contexts. These forms are equivalent:

```ts
input;
Each(input);
input[EACH];
```

A typed signal selection reads only one signal:

```ts
input[A];
```

The semantic checker rejects a definitely invalid key such as `input[5]`, but does not guess the type of a dynamic key. A string selection such as `input["chest"]` is equivalent to `input[Signal("chest")]`: both normalize to the item Signal `{ type: "item", name: "chest" }`, and generated blueprint fields omit that default item `type`. This shorthand does not infer arbitrary namespaces from a prototype name, so virtual selections use an explicit identity such as `input[Signal("virtual", "signal-A")]`. Indexing `networks[i]` remains ordinary collection access when `networks` is a `Network[]`; the executed element is subsequently classified by the DSL operation that consumes it.

`NetworkSignal` is the public type for one concrete Signal selected from one
Network. It is accepted only at an executed function boundary:

```ts
function Scale(value: NetworkSignal): Network {
  const output = new Network();
  output += value.network + 1;
  output += CC(1 * value.signal);
  return output;
}

const input = new Network();
const output = Scale(input[Signal('virtual', 'signal-A')]);
```

`.signal` is the current session's nominal Signal handle. `.network` is a
readonly view of the same logical Network and does not allocate hardware or a
second wire. Binding a `NetworkSignal` parameter creates one readonly borrow;
that parameter selection remains valid only during the call. A concrete
selection can also be returned when recorder-owned state confirms its Network
is owned outside the returning function and any borrow remains live. The
selection keeps the same identity and access token; returning it does not move
the Network. For example, an external inventory can be selected inside a
callback and used afterward:

```ts
const IRON = Signal('item', 'iron-plate');
const inventory = new Network();
const selections = [IRON].map((signal) => inventory[signal]);
const output = new Network();
output[IRON] += selections[0] * 2;
```

A selection backed by a Network created in the returning function, or by a
borrow created there, still cannot escape. A nested callback may return a
selection backed by an ancestor's live borrow for use inside that ancestor;
the ancestor cannot return it past its own borrow boundary. Pair and wildcard
selections remain non-returnable, and later reads still reject moved Networks
and expired borrows with the usual RT2012/RT2017 diagnostics. `NetworkSignal`
does not include bare Networks, Signals, producers, or ordinary objects. A
union such as `NetworkSignal | number` checks the branch at execution time,
including values reached through arrays and objects.

Compact decider conditions also support native quantifiers:

```ts
Anything(input);
input[ANYTHING];
Everything(input);
input[EVERYTHING];

// Short aliases
Any(input);
input[ANY];
All(input);
input[ALL];
```

The same forms can be used as copy-count outputs:

```ts
const one: Network = IF(input > 0, Anything(input));
const all: Network = IF(Anything(input) > 0, Everything(input));
```

The local simulator selects an `Anything` candidate according to its configured
Signal ordering; Factorio's native choice order remains unverified. `Everything`
copies the selected bus and cannot be combined with an `Each` condition. Explicit
wildcard outputs cannot be rebound with `destination[SIGNAL]`; invalid physical
combinations are rejected before a circuit is produced.

`Any` is an exact source alias of `Anything`, and `All` is an alias of `Everything`. Their element-access spellings are `ANY` and `ALL`. The aliases do not change selection order, topology, or generated hardware.

An `Anything` or `Everything` condition can emit a specific signal, for example `IF(Anything(input) > 0, input[A])`, or a compatible Anything/Everything output, including constant-count rows with direct number parameters. A constant-count Anything output is compatible with an `Each` condition; an Everything output is not, including when its parameter default is zero. Native `Each` output requires an `Each` condition and is rejected for quantifier conditions.

## Arithmetic combinators

```ts
const doubled: Network = input * 2;
const sum: Network = left + right;
out += input * 2 + 1;
out[RESULT] += left[A] + right[B];
```

Supported circuit operators are addition, subtraction, multiplication, division,
modulo, power, shifts, and bitwise AND/OR/XOR. Parentheses and left-associative
grouping are preserved. Each circuit operation creates one arithmetic
combinator; parameter-free compile-time subexpressions retain ordinary
JavaScript folding.

A direct number parameter or registered numeric expression may occupy either
constant side when the other operand is a readable circuit Network, selection,
pair, or primary physical facet. The complete circuit operator set applies,
including modulo, shifts and bitwise operations, with physical int32 semantics.
The numeric-only subexpression remains a local DAG and creates no extra device;
two numeric parameters still compose that DAG without hardware. Raw Signal,
wildcard tokens, output rows, Conditions and Sections do not count as readable
circuit operands. Multiplication of a count by a Signal or unqualified wildcard
continues to use the existing output-row rules.

The transformed module dispatches operators from their executed values. When neither operand is a circuit DSL value, JavaScript coercion, loose/strict equality, relational comparison, and lazy `&&`/`||` short-circuit behavior are preserved. When operands are Networks, selections, combinators, or circuit Conditions, the same syntax records physical arithmetic or native decider condition groups.

An explicit output selection has priority, including `.as(SIGNAL)`, `.as(EACH)`,
or a concrete destination binding. For automatic output inference, if either
normalized operand selects `Each`, the output is `Each`. Otherwise the left
nonnumeric concrete Signal wins; if the left operand is numeric, the right
concrete Signal wins. A bare Network, pair, or whole primary combinator output
acts as an `Each` operand. Numeric parameters and registered numeric expressions
remain numeric operands; the compiler does not recover an earlier device's
concrete output label through its primary Network.

Output Signal binding normally belongs to the attachment: use `out[SIGNAL] += expression`,
`to(out)[SIGNAL] += expression`, or `expression.to(out, SIGNAL)`. A physical
`ArithmeticCombinator` additionally supports `.as(SIGNAL)` and `.as(EACH)` to
bind its existing output and return the same handle, including in an intermediate
expression such as `(a + b).as(C) * 2 + d`. For that same output slot,
`.as(signalParameter)` accepts a Signal parameter from the current source
compilation session. `.as(EACH)` requires an Each input operand. These bindings
create no hardware or tick, and conflicting explicit bindings are reported.
Anything/Everything are not `.as` output selections; `destination[EACH]` remains
unsupported. `.as` is not available on other physical families, `Network`,
`Entity`, or pair values; known invalid families report `CL1043`, and a
runtime-only invalid receiver reports `RT2021`. Unknown generic receivers are
checked at runtime rather than rejected statically.

## Decider combinators

Compact and fluent spellings share the same one-decider lowering:

```ts
const copied: Network = IF(input > 0, input);
const selected: Network = IF(input[A] > 0, input[A]);
const fluent: Network = when(input[A] > 0).then(input[A]);
```

`IF` has explicit true and optional false branches. `when` offers the same
shape fluently, including a false-only form:

```ts
const compact = IF(a > 0, [a, 2 * SIGNAL_A], { fallback: b });
const fluent = when(a > 0)
  .then(a, 2 * SIGNAL_A)
  .else(b);
const falseOnly = when(a > 0).else(b);
```

Each branch accepts one output, nested arrays, or ordinary objects; arrays and
object values are recursively flattened in JavaScript iteration order. Bare
Networks mean `Each(network)` in output context. Both branches remain native
`outputs`/`else_outputs` of one physical Factorio 2.x decider. The compiler
validates all output filters and the combined input-connector color capacity as
one device.

Output entries remain ordered and are not deduplicated. Two entries targeting the same SignalID intentionally sum on the output Network, matching native Factorio behavior.

A concrete copy-count output has a less obvious meaning when the final
condition uses native `Each`:

```ts
const result: Network = when(input != 0).then(input[A]);
const explicit: Network = when(input != 0).then(input.into(A));
```

This does not read `A` once. For every signal that passes the `Each` condition,
the decider copies that candidate's input count into output Signal `A`. Thus
`B=10, C=20, D=-5` produces `A=25`. Adding a second row `1 * A` produces
`A=28`, because the constant row also contributes once per matching candidate.
The operation is native per-Each redirection, not a precomputed sum or reduce.
`input.into(A)` is an explicit output descriptor with the same copy count,
source selection, input wire masks, and row multiplicity as `input[A]` in a
final Each-mode condition. It also works on a read-only pair. The descriptor
can appear in `then`/`else`, `IF`, or exact `Decider` output rows, including
arrays assembled at runtime; it cannot be used as an arithmetic or condition
value. Its final Decider condition must use Each, even when the condition and
output rows were assembled dynamically. Raw `input[A]` remains legal with
non-Each conditions and retains its scalar behavior there.

The optional `decider.each-concrete-copy` hint points at an implicit
`input[A]` output row when its final condition uses Each. Hints are hidden by
default; enable the `hint` level to see them. The explicit `input.into(A)` form
does not receive the hint.

Conditions support finite safe-integer constants on either side; each is canonicalized to signed int32 when it enters the circuit configuration. They also support concrete signal-to-signal comparisons and Each comparisons on either side. Each operand keeps its own selected input mask:

```ts
const direct = when(a[EACH] >= b[THRESHOLD]).then(a);

function Gate(input: Readonly<Network>, threshold: NetworkSignal): DeciderCombinator {
  return when(input[EACH] >= threshold).then(input);
}

const left = new Network<R>();
const right = new Network<G>();
const sameSignals: Network = when(left == right).then(left);
```

A bare Network, `Each(network)`, `network[EACH]`, and pair reads normalize to
Each operands; `network[A]` and `NetworkSignal` are concrete scalar operands.
`left == right` compares each matching Signal identity across the two masks,
using zero for a missing identity, rather than forming a Cartesian product.
Operand order and comparator are preserved. Right-side `Anything` and
`Everything` are rejected; left-side Anything/Everything compared with a concrete
Signal retain the existing exclusion of that Signal from their candidate set.
Boolean normalization does not allocate extra combinators.

A concrete condition input may use a source Signal parameter as
`input[channel]` on either side of a comparison. The same readable selection
may be used as a Decider copy output in `outputs` or `elseOutputs`, including
fluent `then`/`else` and `IF` branches. Local bindings resolve that selection
per compilation case. Native parameter export accepts these exact condition
and copy-output slots for concrete item, fluid or virtual Signal defaults,
including non-normal qualities. A bare handle retains its source quality, and
a fixed-quality view changes only that occurrence. Weighted Constant and
Decider constant-output rows may also use
`channel` as the Signal half of a weighted value; a bare `channel` still cannot
act as a Network or numeric operand. See the [weighted Signal parameter
examples](api/parameters.md#weighted-signal-values).

Constant-count Each output is a decider output specification, not multiplication hardware:

```ts
const colors: Network = IF(input > 0, 0x00ff00 * EACH);
```

The decider emits the constant for every active `Each` candidate. The count must be a finite safe integer and is canonicalized to signed int32.

The exact native-shaped source form is `Decider({ condition, outputs,
elseOutputs })`:

```ts
const gate: DeciderCombinator = Decider({
  condition: input[A] > 0,
  outputs: [input[A], 1 * B],
  elseOutputs: [input[B]],
});
```

The configuration is a semantic plain data record, not raw Blueprint JSON. It
must contain `condition`; `outputs` and `elseOutputs` are independently
optional and may be omitted, `undefined`, or empty. Unknown string or symbol
keys, missing fields, accessors, and non-plain records are rejected. The record
is evaluated once in ordinary JavaScript order. Each branch accepts one output
value or recursively nested arrays/plain records; flattening follows insertion
order. Rows are never sorted, merged, or deduplicated, so repeated SignalIDs
retain native multiplicity. At least one row must exist across both branches;
an empty normal branch is valid when `elseOutputs` is non-empty, and an empty
else branch is omitted from the canonical descriptor.

Exact rows reuse the existing output vocabulary: concrete Signal selections,
bare/`Each` sources, `Anything`/`Everything`, and constant-count rows. The
runtime validates the final descriptor, so dynamically computed rows receive
the same native compatibility checks as literal rows. A cyclic container,
array hole, custom or symbol container field, accessor, or unsupported leaf
fails atomically before a producer or Entity is allocated.

Constant-count wildcard rows are written `count * ANYTHING` or
`count * EVERYTHING` and read the default red and green input wires.
The count may be a direct `Param.number` handle or a registered local numeric
expression; `ANY` and `ALL` are aliases. Expression counts use the same
safe-integer-to-int32 boundary. Bounded native typed-formula export can record
them in existing formula parameter metadata when dependencies meet the Param
requirements. Qualified Anything/Everything selections remain explicit
copied-count rows and cannot be multiplied by a count in either order.
`Anything(input)` and `Everything(input)` remain copied-count rows with their
explicit selected input. `count * Anything(input)`, `Anything(input) * count`,
`count * Everything(input)`, and `Everything(input) * count` are rejected:
qualified selections cannot be arithmetic operands.

With trusted canonical `entity:decider-combinator` authority, exact `Decider`
and provider-backed ergonomic `IF`/`when` share one physical linked Decider
Entity and use the canonical linked Entity path when any linked Decider is present.
The producer retains topology and output-row provenance; the Entity owns native
configuration and placement. Without trusted authority, ergonomic `IF`/`when`
retain profile-free behavior, while exact `Decider` fails because its exact
Entity contract cannot be established. The canonical path reuses the current
simulation and readable Blueprint preview and is not Factorio import/export
conformance evidence. See [Entity pipeline](entity-pipeline.md).

## Constant combinator

For a concrete Signal, an owning number parameter or supported local numeric
expression may supply the `CC(...)` count in either operand order, including in
`Section(...)`. These values fill existing Constant filter rows and add no
Arithmetic device; counts remain finite safe integers canonicalized to signed
int32.

```ts
const constants: Network = CC(5 * A, -2 * B);
const rows = [
  [A, 3],
  [B, -4],
];
const generated = CC(
  [A, 1],
  rows,
  new Map([
    [A, 2],
    ['iron-plate', 50],
  ]),
  { [B]: 7, 'copper-plate': 25 },
);
out += CC(5 * A);
to(first, second) += CC(5 * A, -2 * B);
```

`CC` accepts typed counts (`count * Signal`), `[Signal|string, count]` tuples,
nested arrays of accepted rows, `Map<Signal|string, count>`, and plain objects.
Object keys produced by `[Signal]` use the canonical `SignalRef` grammar; bare
strings mean item Signals. Counts must be finite safe integers and are
canonicalized to signed int32.

Rows preserve executed source order, including zeros and repeated Signal
identities; they are neither sorted, merged, nor deduplicated. Maps preserve
entry order and may retain two different Signal handles with equal identities.
Plain objects follow `Object.keys` order and ordinary overwrite behavior.
Arbitrary iterables, enumerable symbol keys, malformed canonical keys, cyclic
arrays, and nesting beyond the bounded container depth are rejected at the
executed `CC(...)` call.

Factorio's `BlueprintLogisticFilter` differs from an ordinary `SignalID`: an
omitted filter quality means “any quality”, while an omitted SignalID quality
means `normal`. Blueprint export therefore writes `quality: "normal"` explicitly
for an unqualified constant row; otherwise the game can import it as an any-quality
filter that does not represent the requested constant. A user-facing any-quality
constant-filter syntax is not exposed until its behavior is covered by the exact
Constant surface and reviewed compatibility fixtures.

`CC()` is valid and creates one empty physical constant combinator. It emits no signals but can still be placed and attached, for example `CC().at(1, 2).to(out)`. An empty generated list in `CC(...entries)` has the same meaning. Like any other combinator, an unattached standalone `CC()` receives `CL2001`, not an error.

`Constant({ isOn, sections })` is the exact section-based form. It accepts an
exact plain configuration object (including `{}`), ordered sections, `active`,
duplicate and zero filters, explicit or omitted Signal quality, and the
entity-wide `isOn` switch. Omitted section `active` and `multiplier` default to
`true` and `1`; omitted quality is canonicalized to ordinary `normal` Signal
identity. Each exact Constant creates one Constant producer and, with trusted
canonical base `entity:constant-combinator` Entity authority, one linked physical
constant-combinator Entity. Other same-type modded prototypes do not make this
selection ambiguous.

Exact `Constant` sections also accept a direct current-session `Param.number`
handle in `multiplier`, alongside direct filter Signal/count parameters. Its
required explicit default and host-local overrides are finite doubles, not int32
counts; one handle used in both multiplier and count must satisfy each slot's
rules. Binding preserves the same physical Constant and linked Entity without
source execution or topology changes. This does not allow symbolic `isOn`,
`active`, `group`, `Param * Section(...)` or `CC` scaling. Native parameter export
still rejects symbolic multipliers (`CP1002`), even with default `1`; ordinary
concrete export retains the default. Non-unit bound values retain the simulator
boundary below, not a modeled numeric output. See the
[complete source and host example](native-objects-deciders-and-parameters.md#constant-multiplier-parameters).

`Section(...)` is the ergonomic data-only fragment for assembling several exact
Constant sections through `CC`:

```ts
const first = 0.5 * Section(1 * A, 2 * B);
const second = 3 * Section({ active: false, group: 'backup' }, 4 * C);
const constants = CC(first, second);
```

A bare Section defaults to `active: true`, no `group`, and multiplier `1`.
Only a finite number on the left of `*` scales a Section; the floating-point
multiplier is preserved without integer conversion. Section options are plain
data and accept only `active` and `group`. A `CC` call uses either raw filter
arguments or nominal Sections, never a mixture; source order becomes the
one-based native section index. Section fragments alone create no topology.

Section `group` and non-unit `multiplier` values are retained through the direct
plan, canonical circuit, and Blueprint JSON. The current sparse-bus simulator
supports active, unit, ungrouped sections and reports `FC1003` for unsupported
configurations; the Known/Unknown value simulator returns a deterministic
Unknown origin for those configurations. These simulator rules are an explicit
model boundary: native Factorio multiplier/group semantics and import/export
conformance still require evidence. `CC` raw signal-value forms retain their
profile-free fallback, while Section-based exact CC requires the trusted base
Constant profile. The former dotted section-helper spelling is not executable
syntax.

The exact arithmetic-combinator form is `Arithmetic({ left, operation, right,
output })`. It is a semantic configuration, not raw Blueprint JSON:

```ts
const A = Signal('virtual', 'signal-A');
const input = new Network();
const comb: ArithmeticCombinator = Arithmetic({
  left: input[A],
  operation: 'multiply',
  right: 2,
  output: A,
});
const out = new Network();
out += comb;
```

The four keys are required and no other keys are accepted. Operations are the
canonical `add`, `subtract`, `multiply`, `divide`, `modulo`, `power`,
`left-shift`, `right-shift`, `bit-and`, `bit-or`, and `bit-xor` names. Operands
are safe integer constants or readable concrete-signal/Network/Pair/Combinator
and `Each` sources; `Anything` and `Everything` are rejected. The output is a
concrete Signal, a direct current-session `Param.signal(...)` handle, or
`Each`/`EACH`. Direct numeric operands also accept `Param.number(...)`. Parameter
defaults are normalized immediately into the concrete configuration; host-local
binding may override the output SignalID and numeric operands without changing
hardware or topology. A bare Signal parameter is not a Network selection and
remains invalid as `left` or `right`. Derived numeric expressions do not enable
parameter keys, Decider output rows, dynamic operations, or other unsupported
configuration fields; the supported Decider threshold is a separate right-hand
condition slot.
Explicit native metadata export still
rejects Signal declarations with located `CP1002`. Ordinary compilation uses
defaults; concrete parameter controls and CLI overrides use chosen bound values.
See [Param](api/parameters.md) and the [complete output and binding example](native-objects-deciders-and-parameters.md#arithmetic-output-signal-parameters).
Numeric values use the same signed-int32
normalization as ordinary arithmetic. Exact Arithmetic requires the trusted
base `entity:arithmetic-combinator` profile and creates one linked physical
Entity; provider-backed ergonomic arithmetic also links when that base
authority is present, while profile-free arithmetic remains entity-free. See
[Entity pipeline](entity-pipeline.md) for the replay boundary.

## Combinators and output connections

Every hardware-producing expression creates its physical combinator immediately. It also creates a canonical primary output `Network`; there is no later materialization step:

```ts
const input = CC(5 * A); // ConstantCombinator
const gated = IF(input[A] > 0, input[A]); // DeciderCombinator
const scaled = gated * 2 + 1; // ArithmeticCombinator
```

`Combinator` is publicly a subtype of `Network`. Network reads, selections, arithmetic, conditions, `pair`, function Network arguments, and `take` use its primary output facet. A `Network` annotation only narrows the visible API; it creates no entity, wire, or temporary Network:

```ts
const physical = input * 2;
const narrowed: Network = physical;
const reused = physical * physical; // both reads use the same primary output
```

The precise physical types are `ArithmeticCombinator`, `DeciderCombinator`, and `ConstantCombinator`. `Combinator` accepts any of them. `Producer` is retained only as a deprecated compatibility alias for `Combinator`; new source should not use it. Concrete annotations on declarations, parameters, returns, and supported container slots validate the executed physical kind. A definite mismatch is `CL1044`; a dynamically selected mismatch is `RT2022` at the executed boundary.

Physical methods remain available on the combinator handle even after one output lane is connected:

```ts
const comb: ArithmeticCombinator = input + 1;
first += comb; // consumes primary output lane
comb.at(10, 4); // still configures the same physical entity
second += comb; // creates and consumes the stable secondary lane
// third += comb;       // RT2028: both output lanes are already consumed
```

Primary and secondary are two logical Networks carried by the red and green wires of one physical output connector. They are constrained to opposite colors and carry the same combinator result. The secondary lane is created lazily, at most once. Repeating destructuring or using aliases never clones the entity or creates additional lanes.

All connection spellings use the same lane allocator:

```ts
out += a + b;
out[RESULT] += left[A] + right[B];
to(first, second) += a + b;
to(first, second)[RESULT] += left[A] + right[B];
(left + right).to(first[RESULT]);
(left + right).to(first, second, RESULT);
```

The free destination form binds an output Signal as `to(first, second)[SIGNAL]`; fluent syntax uses `.to(first, second, SIGNAL)`. The output binding changes the existing physical configuration and adds no combinator. A destination may be an ordinary Network or a Combinator's primary Network facet; pair views and multi-output destinations must be selected explicitly. `.to(first[SIGNAL], second[SIGNAL])` remains invalid. Empty, duplicate, and over-capacity destination lists report `RT2003`, `RT2004`, and `RT2005`. A third sequential lane request reports `RT2028`. The first output binding is retained for the physical combinator: an incompatible later binding reports `RT2023` at the later operation with both binding and creation provenance. `Network += Network` and `Network += number` remain errors; the callable Entity output form is the separate `Network += entity` case documented above and requires a declared profile projection.

`when(condition)` also creates its Decider immediately. `.then(...)` and
`.else(...)` mutate central state shared by every alias:

```ts
const gate = when(input > 0);
const alias = gate;
gate.then(input);
alias.else(fallback);
```

The final object is one physical Decider. Repeated `.then(...)` or `.else(...)`
calls append rows to that branch and return the same handle; they do not create
another device. Every mutation revalidates its input-connector capacity and
color constraints online, and a destination Signal bound before `.then/.else`
is reapplied when the output descriptor becomes complete. One output in each
mutually exclusive `then` and `else` branch may share that binding; adding
multiple outputs to either branch reports `RT2023` at that mutation. A `when`
left without either branch is `RT2022` at finalization.

Arrays and objects are ordinary JavaScript containers; the runtime does not recursively convert their contents. This works naturally because each combinator is already a Network value:

```ts
const stages: Network[] = Array.from({ length: 10 }, (_, i) => input * (i + 1));
const record: { value: Network } = { value: input + 1 };
const squared = stages[3] * stages[3];
```

Container reads are classified when the value is used. A heterogeneous array is accepted until execution reaches an element that is not valid for the requested DSL operation. Storing and retrieving a combinator preserves physical identity and configuration.

Flat typed destructuring of an ordinary container validates its members as combinator handles:

```ts
const handles = [arithmetic, gate];
let [a, d]: [ArithmeticCombinator, DeciderCombinator] = handles;
```

Direct destructuring of one combinator instead projects output lanes:

```ts
const comb = input + 0;
let [primary, secondary]: [Network<R>, Network<G>] = comb;
let [samePrimary, sameSecondary] = comb;
```

Both pairs refer to the same primary/secondary Network identities. Object destructuring is a compatibility spelling for the same flat projection. More than two Network projections are invalid.

After synchronous execution the runtime warns with `CL2001` when a created combinator output was never read or connected. The physical combinator and its dangling primary output remain in the plan; no `$unused` sink is synthesized. Assignment to a variable or container alone does not suppress the warning because only the completed execution can prove whether the output was used.

## Explicit Network transfer

`destination.take(source)` physically unifies two logical Networks without adding a combinator or a tick:

```ts
const source: Network = input + 1;
const destination = new Network();

destination.take(source);
const output: Network = destination * 2;
```

`destination` survives as the owner of the unified Network. `source` is consumed, and every later executed attempt to select it, read it in an expression, attach to it, or move it again reports `RT2012`. Runtime identity is shared by ordinary JavaScript aliases and containers, so an alias such as `const aliases = [source]` cannot bypass the check. The semantic pass validates only definite method-shape errors and leaves dynamic receiver/argument classification to execution.

The direct plan retains the ordered transfer and its source/instance provenance. Before EG construction, lowering maps all earlier producer references to the surviving runtime handle; EG and NCIR therefore contain one physical Network for the union. Contradictory fixed colors such as `Network<R>` taking `Network<G>` report `RT2014`. Taking itself reports `RT2013`. An ordinary non-Network object may still define its own JavaScript `.take(...)` method.

Ordinary JavaScript aliases of a Network share its runtime ownership token; they are not independent ownership copies. Consuming through any alias invalidates every view of the old generation. A returned fresh owner replaces a mutable binding or container slot through ordinary assignment, such as `current = Advance(current)`, `stages[i] = Advance(stages[i])`, or `state.current = Advance(state.current)`. JavaScript evaluates the consuming call before storing its result. No additional `move(...)` or slot-specific syntax is required.

## Both-colors input views

`pair(a, b)` creates an immutable view of two distinct logical Networks on one physical input connector. The two Networks are constrained to opposite wire colors, and matching signal values are summed exactly as Factorio sums its red and green circuit inputs:

```ts
const inputs = pair(red, green);
const selected: Network = inputs[A] + 0;
const doubled: Network = Each(inputs) * 2;
const copied: Network = IF(Anything(inputs) > 0, Everything(inputs));
```

The view works as a bare Each input, through `pair(a, b)[SIGNAL]`, and with `Each`, `Anything`/`Any`, or `Everything`/`All`. Arithmetic, decider conditions, and copy-count outputs retain both input Networks in the direct plan and NCIR. Simulation reads both buses, while blueprint JSON wires each resolved color to the matching input connector. Constructing the view records its color constraint even if the view is saved before a producer uses it.

`pair` neither merges nor owns its inputs. It cannot receive a producer, be passed to `.to(...)` or `to(...)`, participate in `.take(...)`, satisfy `Move<Network>`, or escape a function as an ownership carrier. Definite source forms report `CL1042`; dynamically aliased forms report `RT2020`. `pair(a, a)` and aliases of the same Network are invalid. Moving either input invalidates older pair views through the ordinary `RT2012` ownership-generation check.

Output fan-out remains a separate operation: use `combinator.to(first, second)`, `to(first, second) += combinator`, or direct tuple/object lane projection. A pair is only an input-side view.

Array or flat object destructuring projects the output lanes of one already-created combinator:

```ts
let [a, b]: [Network, Network] = input + 0;
let [green, inferred]: [Network<G>, Network] = input + 1;
let [left, right] = input + 2;
let { primary, mirror }: { primary: Network<R>; mirror: Network } = input + 3;
```

The two bindings are aliases of its stable primary and secondary Networks, so they must resolve to opposite wire colors. Repeating the destructuring returns the same identities. Tuple/object type entries apply independently; omitted annotations are inferred from the executed combinator value. The same syntax used with an ordinary JavaScript array or object retains normal destructuring behavior. Combinator lane projection is currently flat and limited to one or two Network bindings.

Standalone arithmetic, `CC`, `IF`, and `when(...).then(...)` expressions produce warning `CL2001` when their outputs are never read or connected. Their physical entities and dangling primary Networks remain in the plan; no internal sink is created.

## Explicit preview placement

`.at(x, y, direction?)` records an exact Factorio blueprint position on a combinator:

```ts
const placed = (input + 1).at(10.5, -2, 8);
output += IF(input > 0, input).at(12.5, -2);
```

`.at(...)` may run before or after either output lane is connected because the physical handle remains alive. Coordinates must be finite numbers. Direction may be a numeric compile-time constant or a TypeScript enum member and must resolve to an integer from `0` through `15`; omitted direction currently defaults to `4`. Unplaced combinators use the deterministic preview row. Physical collision, reach, and relay validation are not part of this preview.

## Functions

Ordinary JavaScript functions execute during elaboration and are not limited to a compiler-recognized one- or two-parameter template. Parameters and return values may contain ordinary JavaScript values or circuit DSL values; DSL-sensitive operations inside the body are transformed and classified from their executed operands.

```ts
function Scale(input: Readonly<Network>): Network {
  const factor = 2 + 3;
  const scaled = input * factor;
  return scaled + 1;
}

const output: Network = Scale(input);
```

`Readonly<Network>` and `Ref<Network>` are executable function-parameter capabilities:

| Parameter/value type          | Read signals | Receive producer attachment | Participate in `.take(...)` |
| ----------------------------- | ------------ | --------------------------- | --------------------------- |
| `Readonly<Network>`           | yes          | no                          | no                          |
| `Ref<Network>`                | yes          | yes                         | no                          |
| `Move<Network>`               | yes          | yes                         | yes                         |
| owned Network created locally | yes          | yes                         | yes                         |

```ts
function Connect(output: Ref<Network<G>>, input: Readonly<Network<R>>): void {
  output += input + 1;
}
```

The annotations create runtime views over the actual Network identity; they do not copy topology. Aliases and containers therefore cannot bypass the operation matrix. Multiple `Readonly` parameter borrows may overlap, while a `Ref` is exclusive and currently cannot overlap either another `Ref` or a `Readonly` borrow. Call-scoped parameter views expire on function return. An explicitly annotated single `Readonly<Network>` return may instead create a fresh readonly alias of a live Network owned at top level or by an active ancestor function. It retains the same ownership, generation, color and Network identity without adding hardware, a tick or a logical Network. Only the returning frame's borrow link is removed from the new view; the original parameter still expires. Ancestor borrow links remain until that ancestor's own return boundary. The original owner may write once call-scoped borrows finish, while the returned alias cannot write or consume and is invalidated if the owner is moved or consumed. Returning a readonly input as owned, an unannotated readonly input or a Ref borrow directly still reports `CL1040`; a borrow hidden in an executed array/object return reports `RT2017`. A concrete NetworkSignal selection backed by an external owner can cross a return by identity while its access token remains live. A selection backed by a local Network or the returning frame's own borrow still reports `RT2017`; pair selections and expired parameter closures remain restricted. `<R>`/`<G>` inside a capability or return annotation is a real color requirement and a conflict reports `RT2018`.

Every successfully executed capability boundary is serialized in the direct plan as a `capabilityUses` audit descriptor. It records the concrete Network, capability, parameter, optional fixed-color requirement, source span, and dynamic instance path. Direct-plan validation preserves this metadata beside the lowered EG/NCIR circuit; it is visible in CLI JSON and the browser result model but deliberately creates no Factorio entity or wire by itself. Physical effects remain represented by the Network color requirements, `networkTransfers`, `networkPairs`, and producer inputs/attachments.

`Move<Network>` is the explicit consuming parameter mode:

```ts
function Advance(input: Move<Network<R>>): Network {
  input += input + 1;
  return input;
}

const seed: Network = CC(5 * Signal('virtual', 'signal-A'));
const advanced = Advance(seed);
```

Entering `Advance` transfers ownership and immediately invalidates every caller-side alias and old array/object slot that contains `seed`; using one reports `RT2012`. The `Move` view may be read, written, or consumed with `.take(...)`. Returning it transfers a fresh owned view to the caller. Owned Networks nested in arrays and plain objects are transferred recursively, while attempting to return the same owner twice, such as `[input, input]`, is rejected as a duplicate move.

Ownership is affine rather than mandatory-use: a function may consume or drop a `Move` parameter without returning it. The old caller views do not become valid again; trying to use dropped ownership reports `RT2019`. A function also cannot return a caller-owned Network that it never accepted through `Move`; that would be an implicit steal and reports `RT2019`.

Simple parameters in function declarations may omit the capability or the type:

```ts
function Double(input) {
  return input * 2;
}
function Triple(input: Network): Network {
  return input * 3;
}

const input = CC(5 * Signal('virtual', 'signal-A'));
const doubled = Double(input);
const tripled = Triple(input);
const ordinaryNumber = Double(4); // ordinary JavaScript: 8
```

An annotated `Network` parameter receives an unrestricted transparent reference to the executed Network facet without creating a borrow or moving ownership. It emits warning `CL2002` once per declaration when a Network is actually received; explicit `Readonly<Network>` suppresses the warning. Reads, writes, and explicit consumption still consult the shared runtime ownership state. An untyped or `any` parameter preserves the exact executed value: a Network stays a Network, a Combinator stays a Combinator, and ordinary JavaScript values remain unchanged.

Union parameters such as `Network | number`, `Network | undefined`, and `Readonly<Network> | number` select their admitted branch at execution time. Ordinary branches do not create a circuit view; a value matching no branch reports `RT2015` at the call argument. `input: Network<G>` projects the same primary facet and adds a color requirement without creating hardware. A local `: Network` annotation narrows the API, while a `Network` return preserves an unchanged transparent caller alias at the same generation and transfers a Network created by the current function. Explicit `Readonly`/`Ref` parameter borrows still expire on return or throw; only the explicit readonly alias return above creates a new view without extending a parameter borrow's lifetime.

Variables, destructuring bindings, arrays, objects, and closures may hold aliases of one Network. They share the same ownership state and generation. Passing `array[i]` or `record.current` to `Move<Network>` invalidates the old slot value and every other old alias; assign the returned owner back with `array[i] = Transform(array[i])` or `record.current = Transform(record.current)`. A closure that retains a `Readonly`/`Ref` view past the call boundary receives `RT2017` when it later tries to use that expired borrow.

A structural function may declare local Networks, connect combinator outputs to them, and return one of those Networks. Each call receives independent local Networks:

```ts
function MemoCell(input: Readonly<Network>): Network {
  let out = new Network();
  let mem = new Network();
  to(out, mem) += input + 0;
  to(out, mem) += IF(input == 0 && mem != 0, mem);
  return out;
}

const input = new Network();
const output: Network = MemoCell(input);
```

Returning `ArithmeticCombinator`, `DeciderCombinator`, `ConstantCombinator`, or `Combinator` preserves the physical handle and its configuration API. Returning `Network` transfers only its primary Network facet, so the caller cannot recover combinator-specific methods by destructuring or casting. This narrowing is enforced for function declarations and explicitly typed arrow/function expressions as well. Returning an independently owned local Network returns that handle; other local Networks remain private unless returned or connected. A borrowed parameter cannot be promoted to an owned Network return. A function that returns an ordinary value remains ordinary JavaScript, and an error is reported only if the executed value is later used in an incompatible DSL operation.

Each instrumented function boundary receives an independent provenance scope, so generated Networks, combinators, and connections retain the dynamic function path. Async syntax is rejected before execution; imports and multi-module elaboration are not implemented yet.

Default parameter and destructuring expressions are executed only when JavaScript selects the default, and DSL operations inside them use the normal runtime bridge. A binding such as `function Build(input = CC(...))` or `const [input = CC(...)] = []` retains the already-created combinator; Network operations use its primary facet. Earlier-parameter references and ordinary side-effect order are preserved. Combinators created while evaluating a function default retain that invocation's dynamic function path before the body begins.

Static checks resolve user function declarations lexically, including nested declarations. A local binding with the same name does not inherit an outer function's annotations. If the function binding is reassigned, its call signature is treated as uncertain and checked from executed values instead. This uses TypeScript symbol binding only, not TypeScript assignability rules for DSL operators.

Returning an array/plain object inspects its own data properties for Network ownership transfer without invoking getters or custom array iterators. Accessors remain lazy; sparse indices, symbol keys, property descriptors, null prototypes, and frozen/sealed/non-extensible state are preserved when a returned Network requires a new container view. Cycles and shared container references are retained. Ordinary branches without transferred Networks keep their original JavaScript identity, including purely ordinary cycles. A shared container is visited once; two distinct member slots holding the same Network (such as `[input, input]`) remain a double-move error.

All reachable data-member handles are validated before any return transfer. If a later member is borrowed, stale, duplicated, or owned by another function, the failed return leaves earlier members' ownership unchanged, so a `catch` inside the callee can still use them. This is not general JavaScript or circuit-construction rollback: effects performed while evaluating the return expression remain. Maps, class instances, and values hidden behind accessors are not traversed for automatic ownership transfer.

## Executed compile-time control flow

The semantic pass reports only violations it can prove without executing the program. A local parameter or variable whose DSL category is not known stops lookup of an outer binding with the same spelling; it is not assumed to inherit an outer Network fact. The transformed elaboration runtime is authoritative for dynamic operator and method dispatch: the same instrumented syntax may perform ordinary JavaScript work or construct a circuit descriptor depending on the values reached in that execution. The exact supported metaprogramming surface and optional-chain boundary are listed in [Compile-time JavaScript](compile-time-javascript.md).

DSL method arguments may be spread from executed arrays/iterables, for example `combinator.at(...coordinates).to(...destinations)` or `destination.take(...sources)`. These calls retain the usual constraints (two or three placement arguments, one or two output Networks with an optional Signal, exactly one source for `take`); argument count is checked after expansion. Computed method names use the same runtime dispatch as dot access. An ordinary JavaScript method with the same name retains its own argument convention and is looked up once before arguments are evaluated.

Free DSL identifiers are reserved and cannot be shadowed by user bindings. This includes constructors/functions such as `Signal`, `Param`, `Section`, `Network`, `CC`, `Constant`, and `Selector`, plus every documented wildcard alias. `CL1045` points at the conflicting declaration. Object property and method names are unaffected: `object.Each`, `{ All() {} }`, `object.to(...)`, and `object.then(...)` retain ordinary JavaScript meaning. A `.then(...)` or `.else(...)` call is statically a Decider combinator mutation only when its chain is rooted at the reserved `when(...)` builder; uncertain receivers are checked from their executed values.

Ordinary functions, `if` branches, arrays, objects, and all JavaScript loop families execute during elaboration. For example, a regular `for` loop can generate compact `IF` attachments:

```ts
const A = Signal('virtual', 'signal-A');
let input = CC(5 * A);
let output = new Network();

for (let i = 0; i < 10; i++) {
  output += IF(input < i, 1 * A);
}
```

The JavaScript engine executes the loop. It produces one constant combinator and ten decider combinators; the compiler does not statically unroll or pattern-match ten copies. The same executable path is used with and without loops; the web compiler has no static-lowering fallback.

TypeScript numeric enums are erased to frozen ordinary objects. Constant numeric expressions and earlier same-enum member references are folded before execution, so `enum Direction { North = 1 << 2, East }` yields `North = 4` and `East = 5`. If an explicit initializer is dynamic, any following member needs its own explicit initializer; `CL1048` rejects ambiguous auto-numbering instead of inventing a value.

An executed circuit comparison produces a circuit `Condition`, not a JavaScript boolean. Using one directly as an `if`/ternary/`while`/`do…while`/`for` test is `RT2024`; this prevents the branded runtime object from silently acting as truthy. Circuit branching belongs in `IF(...)` or `when(...).then(...)`. Conditions still support `!`, while `!` applied to an ordinary value keeps native JavaScript truthiness.

`for…of`, `for…in`, `while`, and `do…while` use that same runtime path. Their bodies are instrumented for provenance rather than statically interpreted, so arrays and object configuration can control generated hardware. Entering or iterating a loop does not consume the numeric DSL-call limit.

Loop-local contextual Networks and following arithmetic are also executed per iteration:

```ts
for (let i = 0; i < 10; i++) {
  let tmp: Network = IF(input < i, 1 * A);
  output += tmp * 2;
}
```

This creates ten Decider primary output Networks, ten deciders, and ten arithmetic combinators. `tmp` is a source alias for the appropriate eager primary lane in each dynamic iteration; repeated names receive stable instance provenance rather than controlling topology.

Browser compilation reuses one Web Worker across revisions and keeps only the newest queued edit while it is booting or busy. Compilation, profile import, parameter binding and blueprint import have no automatic execution deadline. **Stop compilation** terminates the Worker, cancels dependent tests and discards pending work; the next source edit or explicit recompile starts a new Worker. Tests run in a separate Worker with **Stop tests** for cancellation. Worker startup retains a separate readiness watchdog. This keeps cancellation available for an infinite source loop without imposing a short wall-clock limit on valid programs; it is not the complete untrusted-code sandbox described by the project architecture.

Execution also has a default safety limit of 100,000 circuit-recording DSL calls. Compile-time numeric arithmetic, numeric comparisons, function entry, and loop iteration are not charged. Calls that create or inspect circuit-language values are charged; the limit is still not a Factorio combinator or simulator-tick cap. Exceeding it reports `EX1003`. Function calls and loop bodies contribute instance paths such as `function Scale`, `for i=7`, and `while #2` to every Network, producer, and attachment created inside their dynamic scope.

The current language does not require generation to be reproducible. Code may deliberately use ambient values such as time or randomness; naturally, the resulting blueprint can then differ between compilations. A future reproducible-build mode may restrict or inject those inputs, but full sandbox hardening is currently a low-priority task. The step and wall-clock limits remain because they protect editor availability rather than enforcing determinism.

## Current diagnostic groups

- `CL1xxx` — source lowering and semantic errors
- `CL2001` — non-fatal unused-producer warning
- `CL2002` — non-fatal implicit read-only Network parameter warning
- `EX1xxx` — transformed JavaScript execution errors and availability limits
- `RT1xxx` — direct-plan descriptor/schema failures
- `RT2xxx` — runtime ownership, topology, and color failures

Diagnostics use half-open source spans. Configurable advisories retain their
rule ID/category and may include bounded dynamic instance paths or grouped
occurrence counts; `note` and `hint` remain semantic levels even when an editor
renders them as informational markers. A color conflict includes related
Network declarations when available. See the [diagnostic policy contract](diagnostics.md#configurable-diagnostics)
for project JSON overrides.

See the [diagnostics catalog](diagnostics.md) for common codes and corrective actions.

## Current limits

- Multi-file module linking and asynchronous top-level elaboration are unsupported.
- A fully capability-secure sandbox for arbitrary shared source is not implemented; compile only source you authored or explicitly trust.
- General language-service features and source-editing schematic write-back are not provided.
- Blueprint exchange is bounded and lossless, but decoding does not reconstruct CombLang source or certify native Factorio behavior.

Implemented ownership and `pair` behavior, its executable evidence, and explicitly deferred design questions are described in the [ownership and multi-network contract](ownership-and-multi-network.md). Candidate syntax there is not part of this reference unless it is identified as implemented and tested.
