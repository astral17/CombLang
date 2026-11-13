# Param

[Documentation](../README.md) · [Signal](signal.md) · [Arithmetic](arithmetic.md) · [Constant](constant.md) · [Selector](selector.md)

Declare an editable configuration value. A number default may be explicit or
deterministically selected from the supported numeric fields in the complete
source compilation. A parameter is not a Network or a signal count that changes
every tick: binding changes fields of already-created hardware, not its topology
or the execution of source loops.

## Signatures

Source globals, not importable TypeScript library declarations:

```text
Param.number(label[, defaultValue[, metadata]]) -> opaque number parameter
Param.signal(label[, defaultSignal]) -> opaque Signal parameter
```

| Argument              | Contract                                                                                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`               | Required nonblank string. Preserved display text, not a unique key.                                                                                                          |
| Number `defaultValue` | Optional finite number; omit it or pass `undefined` to request an automatic local default. Each field applies its own numeric rules.                                         |
| `defaultSignal`       | Optional current-source `Signal(...)` handle, including optional quality; omit it or pass `undefined` when each test must bind a value. Not a plain `{ type, name }` object. |
| Number `metadata`     | Optional plain data record with `variable?: string`, `formula?: string`, `dependent?: boolean`.                                                                              |

Defaults are positional; there is no `{ default: ... }` wrapper. Numeric
metadata remains the third argument, so there is no second-position metadata
overload. `Param.signal` accepts one or two arguments and no metadata. Creating
a declaration creates no combinator, wire or tick delay. Distinct declarations
remain distinct even when their labels and defaults are equal.

The returned source value is opaque. It has no readable `.defaultValue`,
`.metadata`, `.id` or `.value` properties; declarations are listed through the
CLI, browser controls or the embedding API instead.

## Supported fields

Use parameters in these exact configurations and in the source operator form
listed below. Exact Arithmetic operands, Constant numeric slots, Decider
thresholds, and Selector select indices also accept the limited derived source
expressions described below:

| Constructor                           | Field                                                                                                       | Accepted source value                                                                                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Arithmetic`                          | `left`, `right` as constant operands                                                                        | Number or local numeric expression, including owning Signal `.stackSize`                                                                                                   |
| `Arithmetic`                          | `left`, `right` as Signal operands                                                                          | Readable `Network[SignalParameter]`                                                                                                                                        |
| Source Arithmetic operator            | Numeric operand opposite a readable circuit operand                                                         | Number or local numeric expression, including owning Signal `.stackSize`                                                                                                   |
| Source Arithmetic operator            | Signal read operand                                                                                         | Readable `Network[SignalParameter]`                                                                                                                                        |
| `Arithmetic`                          | `output`                                                                                                    | Signal or Signal parameter                                                                                                                                                 |
| Source Arithmetic operator            | Existing output slot through `.as(...)`                                                                     | `Param.signal(...)`                                                                                                                                                        |
| `Constant`                            | `sections[].filters[].value`                                                                                | Number, number parameter or local numeric expression                                                                                                                       |
| `Constant`                            | `sections[].filters[].signal`                                                                               | Signal or `Param.signal(...)`                                                                                                                                              |
| `Constant`                            | `sections[].multiplier`                                                                                     | Number or local numeric expression                                                                                                                                         |
| `Decider`, `when`, or `IF`            | Right-hand numeric comparison threshold in `condition`, including nested conditions                         | Number, local numeric expression including owning Signal `.stackSize`, or recipe ingredient amount/expression                                                              |
| `Decider`, `when`, or `IF`            | Concrete Signal operand in either comparison input slot, selected as `network[signalParameter]`             | `Param.signal(...)`                                                                                                                                                        |
| `Decider`, `when`, or `IF`            | Copied output Signal selected from a readable Network, such as `input[channel]`                             | `Param.signal(...)`                                                                                                                                                        |
| `Decider`, `when`, or `IF`            | Constant output row written as `number * Signal`, `EACH`, `ANYTHING`, or `EVERYTHING` (`ANY`/`ALL` aliases) | Number, number parameter, local numeric expression including owning Signal `.stackSize`, or recipe ingredient amount/expression; Signal parameters in weighted Signal rows |
| `Selector` with `operation: 'select'` | `index`                                                                                                     | Number, Signal, Signal parameter, direct recipe ingredient amount or local numeric expression containing amount leaves or Signal `.stackSize`                              |
| `Selector` with `operation: 'count'`  | `output`                                                                                                    | Signal or Signal parameter                                                                                                                                                 |

An owning Signal parameter also exposes the read-only symbolic numeric
property `.stackSize` (or `['stackSize']`). It can be used in existing int32
numeric slots: Constant filter counts, exact or operator Arithmetic operands,
Decider comparison thresholds and constant then/else counts, and a Selector
Select index. For example:

```typescript
const material = Param.signal('Material');
const input = new Network();
const output = new Network();
const selected = new Network();
output += CC(material.stackSize * Signal('virtual', 'signal-A'));
output += input[Signal('virtual', 'signal-A')] + material.stackSize;
output += when(input[Signal('virtual', 'signal-A')] > material.stackSize).then(
  material.stackSize * Signal('virtual', 'signal-B'),
);
selected += Selector({ input, operation: 'select', index: material.stackSize });
```

When bound to an item, the property reads that selected item's stored stack
size; it does not inspect recipes or adjust for quality. A valid fluid or
virtual Signal has no stack size, so its direct numeric slot or the whole
composed slot keeps its final original. Each stack-dependent root receives a
chosen, unused signed-int32 original even when its current item default
resolves. Local item binding computes the selected item's actual stack size.
Known int32 defaults,
numeric slot literals, resolved slot values, and other derived originals are
reserved during allocation. Repeated uses of one root share its original, and
distinct roots retain distinct originals. A default-free parameter can be
declared and exported before it has a value, but a concrete binding that
evaluates a slot must supply one. The native Number row uses the allocated root
original and a `pN_s` formula that references the owning Signal ID; it creates
no extra Signal ID row. Fixed-quality views do not expose this property. It does not
enable Section multiplier or other unsupported fields, and it does not imply
Factorio in-game formula evaluation.

A Factorio 2.1.24 [placed capture](../../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json)
with [provenance](../../packages/compiler/src/fixtures/native-stack-quality-placed.provenance.json)
recorded `Material.stackSize` as 50 in direct Constant, Arithmetic and Decider
numeric fields, and `(Material.stackSize * x) + 3` as 203 in a composed Constant
count, Decider else count and Selector index at `x = 4`. The sulfuric-acid
`NoStack.stackSize` field retained its original 4. This records only those
stored fields for that source, selected values, version and mod set; it does not
define current native originals, general formula behavior or circuit ticking.

Every Signal parameter slot in this table also accepts a fixed-quality view
created with `parameter.withQuality(quality)`. The view keeps the original
parameter as its binding root; it does not declare another parameter. Binding
the root to `iron-plate/rare` leaves a plain use at rare while qualified uses
select their own qualities. Requalifying a view replaces its previous fixed
quality. The same behavior applies to Constant/CC, exact and operator
Arithmetic slots, Decider condition and output slots, and Selector index/count
slots.

The same capture preserves nine non-Constant quality occurrences: three
Arithmetic fields, four Decider fields, and the Selector Select index and Count
output. In the native placement, an unqualified occurrence kept its source
`rare` quality even though the chosen `Material` value was normal; fixed normal
and legendary occurrences kept their own qualities. Concrete local binding and
native placeholder substitution are separate layers, so full configuration
equality is not expected from this case. This is a bounded occurrence result,
not arbitrary quality substitution evidence.

In addition to the `Arithmetic.output` constructor field, a Signal parameter can
occupy the same output slot on an existing physical Arithmetic from source
operators through `.as(parameter)`. It returns that same handle, adds no stage,
and supports both defaulted and default-free Signal declarations. The parameter
must belong to the current source compilation session; other receiver types do
not gain `.as` support.

For native typed-formula export, a registered expression in an exact or source
operator Arithmetic constant operand, Constant filter `value`, constant-right
threshold of an exact Decider/`when`/`IF`, numeric `index` of a Selector
`select`, or Decider constant output count can produce a formula row. Constant
section multipliers remain local binding only. Direct recipe ingredient amounts
can also occupy Selector indices, Decider thresholds and constant output counts;
expressions containing amount leaves retain the final root original and render
their leaves through the owning Signal parameter and ingredient index. A direct number
parameter in a Decider constant output is exported as its native original count.
Native Signal placeholders are a separate bounded feature
for Constant filter `signal`, Arithmetic `first_signal`, `second_signal` and
`output_signal`, Selector Signal `select.index`, Selector `count.output`,
the concrete left/right Signal operands of Decider conditions, and copied
Decider output Signal rows and weighted Decider constant-output Signal slots.
In `select`, that Signal
provides the numeric index from the input network; it does not name the selected
output. In `count`, it names the Signal that receives the count. A referenced
number declaration is retained
as an original row even when its original value has no direct physical slot;
truly unreferenced declarations remain unsupported.

Default-free Signal construction supports these direct slots:
`Constant` filter `signal`, Arithmetic `first`/`second`/`output`, `Selector`
select `index`, `Selector` count `output`, both concrete Signal operands in
Decider conditions, copied Decider output Signal rows, and weighted Decider
constant-output Signal slots. Arithmetic input slots accept a
Signal parameter only through a readable selection such as `input[channel]`;
the bare `channel` handle is not an operand. In a select operation, the bound Signal is read
from the input network as the numeric index; it does not name the selected
output. In a count operation, it names the output Signal receiving the count.
The Constant filter count may be literal or use an existing explicitly or
automatically defaulted numeric slot. Automatic numeric allocation and
Signal-template allocation are independent: the numeric original remains a
real number default, while the private native template uses an allocated
`parameter-N` identity only for each Signal slot. A shared handle used by
Constant, Arithmetic input/output, and Selector slots keeps one declaration
and one placeholder. A concrete Arithmetic destination binding, `.as(SIGNAL)`,
or `.as(signalParameter)` shadows that operation's inferred/configured output
only; any parameterized input read remains live and still requires its binding.
Unreferenced declarations remain unsupported. The public compilation artifact contains no concrete plan or
resolved circuit, and a Signal placeholder is never a test default. Parameter
listing reports the chosen numeric default and omits
`defaultValue` for each required Signal. Every test case that uses such a Signal
must provide an explicit binding; a missing value or `parameters: []` fails with
located `CP1002` before that case's callback, while a later independently bound
case can still run. Bindings accept item, fluid, or virtual Signals and preserve
quality. `blueprint export --parameters` emits native placeholder metadata;
concrete export requires an explicit `--overrides` value. This structural
export is not Factorio acceptance evidence.

#### Fixed-quality Signal parameter uses

Use a fixed-quality view when a slot should follow a chosen item/type/name but
keep a particular quality. A plain use keeps the complete source default or
binding, including its quality:

```javascript
const material = Param.signal('Material', Signal('item', 'iron-plate', 'rare'));
const normal = material.withQuality('normal');
const legendary = material.withQuality('legendary');
const output = new Network();
output += CC(1 * material, 2 * normal, 3 * legendary);
```

```javascript
test(
  'keeps fixed qualities under one Material binding',
  ({ network, tick, expectSignal }) => {
    tick();
    expectSignal(network('output'), Signal('item', 'iron-plate', 'rare')).toBe(1);
    expectSignal(network('output'), Signal('item', 'iron-plate', 'legendary')).toBe(3);
  },
  { parameters: [{ id: 0, value: Signal('item', 'iron-plate', 'rare') }] },
);
```

All rows depend on the same `Material` declaration and native ID. The
fixed quality is stored on each occurrence; the ID's `quality-condition`
remains the existing normal-quality `=` choice condition. Qualities are checked
against selected provider data when quality capability is available. The
source default keeps its full quality for ordinary uses; `withQuality(...)`
changes only the quality of that occurrence. This is structural/export behavior, not in-game
replacement or placement evidence.

#### Automatic numeric defaults with a required Signal

Create the symbolic circuit in `main.factorio.ts`:

```javascript
const count = Param.number('Count');
const channel = Param.signal('Channel');
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: count }] }] });
```

Register the independently bound case in `circuit.test.js`:

```javascript
test(
  'bind the required channel',
  ({ network, expectSignal, tick }) => {
    tick();
    expectSignal(network('output'), Signal('item', 'iron-plate')).toBe(2);
  },
  { parameters: [{ id: 1, value: Signal('item', 'iron-plate') }] },
);
```

Arithmetic Signal reads also work in source operators and exact constructors.
For example, the operator reads only the selected channel, and `.as(...)`
shadows only the second operation's output:

```javascript
const channel = Param.signal('Channel');
const gain = Param.number('Gain', 2);
const input = new Network();
const output = new Network();
output += input[channel] * gain;
output += (input[channel] + 1).as(Signal('virtual', 'signal-result'));
```

Each case using a default-free channel still needs an explicit Signal binding.
Weighted Constant and Decider Signal rows also accept that channel as the
Signal half of a weighted value. `.as(channel)` on non-Arithmetic values and a
bare `channel` as a numeric or circuit operand remain unsupported. Browser case
controls and broader producer slots remain pending. The bounded `.stackSize`
dependency described above is available in the listed numeric slots; other
public property dependencies remain unsupported.

#### Weighted Signal values

A weighted source value can use an owning Signal parameter or a concrete Signal
as its Signal half. The count can be a finite safe-integer literal, a number
parameter, or an existing local numeric expression; with a concrete Signal,
either operand order is accepted. This notation fills Constant/CC filter rows
and Decider constant-output rows; it does not create an Arithmetic combinator
or read a Network. CC and Section retain row order and section options, and an
exact Constant filter can use the same Signal and count slots directly.

Complete source (`main.factorio.ts`):

```javascript
const channel = Param.signal('Channel');
const count = Param.number('Count', 3, { variable: 'x' });
const formula = count * 2 + 1;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
input += CC(5 * A);
output += CC(Section({ active: true }, 2 * channel), Section(count * channel));
output += CC(count * A);
output += CC(A * count);
output += CC(Section(formula * A));
output += Constant({ sections: [{ filters: [{ signal: channel, value: count }] }] });
output += when(input[A] > 0)
  .then(2 * channel)
  .else(count * channel);
```

Case binding (`circuit.test.js`):

```javascript
test(
  'binds the selected channel for weighted rows',
  ({ network, expectSignal, tick }) => {
    tick(2);
    expectSignal(network('output'), Signal('virtual', 'signal-A')).toBe(37);
    expectSignal(network('output'), Signal('virtual', 'signal-B')).toBe(22);
  },
  {
    parameters: [
      { id: 0, value: Signal('virtual', 'signal-B') },
      { id: 1, value: 9 },
    ],
  },
);
```

The case changes the selected Signal and the owning number parameter. It checks
both operand orders and the derived expression against the same bound value;
reset restores the declaration default. Native export uses numeric formula rows
for the concrete weighted counts and the existing shared Signal placeholder
pool for the selected channel. This is structural projection and simulator
binding evidence, not Factorio acceptance evidence.

#### Copied Decider output Signal parameters

A selected read such as `input[channel]` can supply the Signal field of a Decider
copy output. This works in exact `Decider`, `IF`, and fluent
`when(...).then(...).else(...)` forms, including an else-only builder. The
selected Network stays attached to its branch row, and binding changes the
selected Signal without rerunning source.

```javascript
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const alternate = new Network();
const output = new Network();
input += CC(5 * A);
alternate += CC(9 * B);
output += when(input[channel] > 0)
  .then(input[channel])
  .else(alternate[channel]);
```

The default binding copies A=5 on the true branch. A test case bound to B sees
no B on `input`, so the false branch copies B=9 from `alternate`:

```javascript
test(
  'copies the selected Signal',
  ({ network, expectSignal, tick }) => {
    tick(2);
    expectSignal(network('output'), Signal('virtual', 'signal-B')).toBe(9);
  },
  { parameters: [{ id: 0, value: Signal('virtual', 'signal-B') }] },
);
```

Default-free declarations use the same explicit per-case binding rule. Native
templates use the existing shared `parameter-0` through `parameter-9` pool for
condition, copied-output and weighted constant-output occurrences. Bare
`channel` output values, wildcard-bound Signal parameters and Decider
`.as(channel)` remain unsupported.

#### Recipe ingredient binding, Constant counts, and Arithmetic inputs

Source `.ingredient(index).signal` and `.amount` bindings resolve the exact
same-name recipe from the fixed prototype provider and use its zero-based
ingredient sequence. Raw Factorio imports normalize that sequence to effective
game order; already-normalized provider arrays are consumed as stored. When the
recipe exists but the index is outside its array, including an empty ingredient
list, host resolution records an absent dependency. Invalid indices, missing
bindings and unavailable recipe data remain errors. A valid item, fluid, or
virtual Signal whose prototype data is available but which has no exact-name
recipe leaves an amount-only formula unresolved and retains its allocated
original. Unavailable prototype data remains an error. Unknown recipes remain
errors for `.signal` uses. Local source binding is supported. Native
parameter-template export supports derived `.signal` in exact Constant filter
Signal and Selector select-index slots, and `.amount` in Constant filter-count
slots, exact/source Arithmetic numeric operands, and Selector Select indices.
Arithmetic accepts a direct amount or a bounded expression containing amount
leaves, paired with its existing circuit operand. Selector indices accept a
direct amount or a bounded expression containing amount leaves. The weighted
`amount * Signal` form still normalizes into a Constant row. In a Decider branch the finished row can fill the existing
constant output-count slot for supported concrete Signal and unqualified
wildcard roles; it does not become an Arithmetic operand or change wildcard
candidate/copy semantics.

The two Selector ingredient fields keep their own meanings. When a selected
ingredient Signal is absent, `.signal` clears the native Select index Signal
(canonical numeric index 0). An `.amount` index is numeric; an absent, fluid, or
otherwise unresolved amount retains the immutable final int32 original. An
expression keeps its final expression original and never evaluates on an
unresolved leaf fallback.

Bounded Factorio 2.1.23 observations show missing IDs are handled by field role:
Constant filters disappear; a missing Decider left Signal removes that
condition and can require join adjustment; a missing right Signal is cleared;
then/else output rows remain while their Signal field is removed; Arithmetic
and Selector Signal fields are cleared. Devices remain. In a captured mixed
condition, `A || missing && B` became `A || B`, so filtering the missing
condition while retaining its old join would be incorrect. These cases do not
establish a general boolean rewrite or simulate resulting circuit truth/output.

Factorio's `sort_item_ingredients` defaults to true: raw conversion sorts item
ingredients by group `order_in_recipe` (falling back to group `order`), group
name, subgroup order/name, then item order/name using UTF-8 lexical ordering;
fluids follow in authored order. Explicit false preserves authored item order.
Already-normalized arrays are not sorted again. A captured Factorio 2.1.23
runtime snapshot matched normalized ingredient identities and amounts for all
662 available recipes, and this comparator reproduced all 662 ingredient arrays.
The explicit false path follows the documented prototype property and was not
sampled in that game run.

The pinned Factorio 2.1.24 quantity capture records three roots and ordered
runtime ingredients. Native formulas `p0_i1..i3` and `p1_i1..i2` produced the
captured item amounts; fluid and absent rows retained their original counts.
Literal and arithmetic controls passed. Earlier all-zero captures, which also
failed arithmetic controls, do not define ingredient amounts. This bounded
evidence supports the exact Constant count bridge below. Arithmetic amount
support is covered by local source binding and structural native-template tests;
it adds no new native placement, edit, or save/reopen claim.

An isolated Constant filter control retained count 1337 with explicit quality
`normal`; an otherwise matching virtual filter with omitted quality exported
count 0 in both placements. This is a filter-specific native observation, not
a rule changing omitted quality on source Signal handles or all blueprint fields.

#### Default-free Selector Signal slots

Keep select-index and count-output examples in separate source and test files:
the two slots have different meanings. The select index below is also written
to the input bus, so the bound Signal's value chooses the second-ranked input
Signal. Circuit source (`main.factorio.ts`):

```javascript
const index = Param.signal('Index channel');
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const selected = new Network();
input += Constant({
  sections: [
    {
      filters: [
        { signal: A, value: 5 },
        { signal: B, value: 3 },
        { signal: index, value: 1 },
      ],
    },
  ],
});
selected += Selector({ input, operation: 'select', index });
```

Test file (`circuit.test.js`):

```javascript
test(
  'bind the numeric select index channel',
  ({ network, expectSignal, tick }) => {
    tick(2);
    expectSignal(network('selected'), Signal('virtual', 'signal-B')).toBe(3);
  },
  { parameters: [{ id: 0, value: Signal('virtual', 'signal-index', 'rare') }] },
);
```

For count, the bound Signal names the output channel and its count is the number
of distinct input Signals. Circuit source (`count.factorio.ts`):

```javascript
const count = Param.signal('Count channel');
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const counted = new Network();
input += CC(5 * A, 3 * B);
counted += Selector({ input, operation: 'count', output: count });
```

Test file (`count.test.js`):

```javascript
test(
  'bind the count output channel',
  ({ network, expectSignal, tick }) => {
    tick(2);
    expectSignal(network('counted'), Signal('fluid', 'water', 'rare')).toBe(2);
  },
  { parameters: [{ id: 0, value: Signal('fluid', 'water', 'rare') }] },
);
```

Both slots use the existing required-Signal binding mechanism and share its
native placeholder pool with Constant and Arithmetic Signal slots. They do not add Selector
operations or create a placeholder default; plain concrete export still
requires explicit bindings.

#### Default-free Arithmetic output Signal slot

The bound Signal names the Arithmetic result. Keep the circuit source and test
case separate so a native placeholder cannot be mistaken for a concrete test
value. Circuit source (`main.factorio.ts`):

```javascript
const result = Param.signal('Result');
const amount = Param.number('Amount', 5);
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
input += CC(4 * A);
const first = (input[A] + 1).as(result);
output += first[result] * amount;
```

Test file (`circuit.test.js`):

```javascript
test(
  'bind the Arithmetic output channel',
  ({ network, expectSignal, tick }) => {
    tick(3);
    expectSignal(network('output'), Signal('item', 'iron-plate', 'uncommon')).toBe(25);
  },
  { parameters: [{ id: 0, value: Signal('item', 'iron-plate', 'uncommon') }] },
);
```

This operator keeps one Arithmetic device for its stage and returns the same
physical handle. The required Signal occupies the existing output slot and flows
to the downstream read and inferred output. It uses the same required-Signal
snapshot and shared native placeholder pool as Constant and Selector. CLI, Worker,
and source-aware host tests accept explicit per-case bindings; native metadata
export remains distinct from concrete export. A placeholder is never a test
default. Copied Decider output Signal rows use the same shared native placeholder
pool, as do weighted Constant and Decider output Signal slots. Bare Signal
parameter values remain unsupported.

This nominal Signal slot matrix includes concrete Decider condition inputs and
copied Decider output Signal fields in `outputs` and `elseOutputs`. Once a Signal
handle is authenticated in one of the supported slots, native projection also
replaces equal concrete Signal identities in linked Decider condition and
then/else output fields. Local binding remains nominal for each selected
condition or copied-output Signal.

Arithmetic constants, Constant filter counts, Decider thresholds and numeric
Selector indices require finite safe integers, then normalize to signed int32.
Constant section multipliers remain finite doubles. If one parameter is reused
in several fields, its chosen value must satisfy every field's rules. Values
are not rounded or clamped to make a failed binding pass.

A number parameter may form a local source expression with finite numbers and
other owning number parameters using binary `+`, `-`, `*`, `/`, `**` or unary
`-`. Division and exponentiation use finite JavaScript-number semantics inside
this configuration DAG, not Factorio device arithmetic. Zero denominators,
negative bases with non-integral exponents, zero with a negative exponent and
overflow produce a non-finite result and a located `CP1000` error; JavaScript
`0 ** 0` is 1. Fractions are allowed at intermediate nodes, while
the final destination still applies the integer or finite-double rule above. The
opaque result is evaluated by the registered numeric DAG only when it occupies
an exact Arithmetic `left` or `right` constant slot, the numeric side of a
source Arithmetic operator with one readable circuit operand, a direct Constant
filter count, a Constant section multiplier, the right-hand numeric threshold
of an exact Decider, `when(...).then(...).else(...)`, or
`IF(condition, then, else)` condition (including nested AND/OR conditions), or a
Selector `select` index. The operator form creates one physical Arithmetic
device; the numeric DAG itself adds no hardware. It does not re-execute source
during binding. Count, threshold and Selector-index results must be finite safe
integers before existing signed-int32 normalization; multipliers remain finite
doubles. Parameter-free JavaScript arithmetic remains ordinary JavaScript.
Modulo, shifts and bitwise operations are available to physical source operators
when paired with a readable circuit operand; they remain unsupported in a pure
numeric DAG. TypeScript `^` remains bitwise XOR, not power. Derived expressions
are not booleans, circuit Conditions or native formula strings.

### Registered Math functions

The local numeric DAG also captures the original `Math.abs`, `Math.log2`,
`Math.sign`, `Math.min` and `Math.max` functions when a call has at least one
direct owning number parameter or derived numeric expression argument. In this
symbolic form, `abs`, `log2` and `sign` require exactly one argument; `min` and
`max` require 2–255. Every argument must be a finite number, an owning number
parameter or an expression from the same parameter session. Results stay
opaque and are available only in the exact local configuration slots listed
above.

Recognition uses the original function identity, not a `Math`/method spelling:
aliases, destructuring, computed members and getters returning one of these
original functions work. The callee is prepared before its arguments, and
rebinding uses the same captured implementation even if source later changes a
`Math` property. Calls without a direct symbolic argument remain ordinary
JavaScript, including native coercion and arity behavior. Shadowed lookalikes,
other Math methods, and `.bind`/`.call`/`.apply` wrappers do not gain symbolic
support. Native formula projection of these call nodes is structural only;
Factorio formula acceptance, evaluation and placement remain unverified.

```javascript
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const E = Signal('virtual', 'signal-E');
const F = Signal('virtual', 'signal-F');
const amount = Param.number('Amount', 8, { variable: 'x' });
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: A, value: amount },
        { signal: B, value: Math.abs(amount - 20) },
        { signal: C, value: Math.log2(amount) },
        { signal: D, value: Math.sign(amount - 20) },
        { signal: E, value: Math.max(amount, 16) },
        { signal: F, value: Math.min(amount, 4) },
      ],
    },
  ],
});
```

The local defaults are 8, 12, 3, -1, 16 and 4. Binding Amount to 16 changes
the concrete counts to 16, 4, 4, -1, 16 and 4 without rerunning the source.
The typed native exporter can structurally represent these calls in supported
formula slots, but that output is not Factorio conformance evidence.

A Signal parameter in a Selector index changes which input Signal provides the
index count; it does not specify the selected output. A Signal parameter is not
a scalar Arithmetic operand by itself; use a readable selection such as
`input[channel]` rather than replacing the index in `input[A]` with the bare
handle.
`selectMax`, section `active`/`group`, operations, Network identities and generic
Entity raw configuration are not parameterized by this API.

### Automatic numeric defaults

Omit the numeric default or pass `undefined` in the second position to request
one. The compiler chooses a distinct nonzero signed-int32 value after executing
the source once, reserving explicit values and supported numeric producer fields
from exact Constant, Arithmetic, Decider and Selector configurations. The chosen
value is the displayed default and the value restored by Reset; an override
changes only slots that reference that parameter. This allocation adds no
devices or ticks.

Automatic allocation is accepted only when every live physical Entity in the
source is accounted for by one of those supported exact producer families. An
implicit recipe-ingredient quantity original uses this same whole-source gate,
even when the source declares no automatic `Param.number`. An unsupported,
generic or unlinked Entity causes a located `CP1002` rather than an unverified
collision claim. Existing explicit-default-only source is not subject to this
new whole-source gate. Existing typed numeric expressions may also
depend on automatically defaulted numbers in the supported source producer
slots described below; this does not enable arbitrary JavaScript arithmetic or
new parameterized fields.

This complete example chooses 3: the implicit Constant multiplier reserves 1,
and the explicit second filter reserves 2.

```javascript
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Count');
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: A, value: amount },
        { signal: B, value: 2 },
      ],
    },
  ],
});
```

Listing and initial binding show Count = 3. Binding it to 9 changes only the
first filter; Reset restores 3 without executing the source again.

#### Typed expressions over automatic defaults

The compiler chooses each automatic original once with the existing
deterministic allocator, after reserving explicit originals and concrete or
explicit-only expression values. It then evaluates registered typed numeric
expressions with those chosen bindings. The compiler does not search for a
different original to make an expression integral, finite, or collision-free.
If the chosen value makes the final producer slot invalid, binding reports the
existing located slot-domain error. Native formula projection also requires an
explicit valid `metadata.variable` for every number dependency. If a generated
formula original collides with another declared original or a reserved literal,
native export reports its existing `CP1002`; it does not reselect defaults.
Supplying an explicit default remains an escape hatch when an automatic choice
does not fit the intended expression.

This complete source uses an automatic original in both a direct Constant count
and a registered expression. Count is 2 because the implicit section multiplier
reserves 1; the expression produces 3. Local binding to 9 changes the two rows
to 9 and 10, and Reset restores 2 and 3. Native export retains Count's original
and emits the expression as a formula row. This is structural export, not proof
that Factorio evaluates the formula:

```javascript
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const count = Param.number('Count', undefined, { variable: 'count' });
const output = new Network();
output += CC(count * B, (count + 1) * A);
```

Direct Decider constant output rows (`amount * A`, `amount * EACH`,
`amount * ANYTHING`, or `amount * EVERYTHING`; with `ANY`/`ALL` aliases) also
participate in automatic numeric allocation and local binding. A direct number
parameter is retained in native parameter metadata and projected to the exact
normal or else output row using its effective original count. Owning derived
expressions such as `(amount + 1) * A` and `(amount * 2) * ANYTHING` bind locally
with the same count validation. In bounded typed-formula mode, an expression in
these exact output slots also produces a formula row in native parameter
metadata. Qualified selections such as `amount * Anything(input)` or
`Anything(input) * amount` are not accepted in either operand order. Anything
output counts remain compatible with Each conditions; Everything output counts
do not.

## Complete circuit example

Requires trusted canonical Arithmetic authority from the configured
[prototype environment](../prototype-environment.md), available in the bundled
workbench profile. Exact constructors and ordinary operator expressions are
different source forms; this example uses the supported exact fields:

```ts
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const result = Param.signal('Result', Signal('virtual', 'signal-B'));
const input = new Network();
const output = new Network();
input += CC(2 * A);
output += Arithmetic({
  left: input[A],
  operation: 'add',
  right: amount,
  output: result,
});
```

Two devices. T0 is empty; with defaults, output B is 5 at T1 and 7 from T2.
Binding Amount to 11 and Result to `signal-C` with quality `rare` instead emits
rare C = 11 at T1 and 13 from T2. There is no extra adapter, device or tick.
Both declarations may be reused in other supported fields without copying them.

## Edit and bind values

The workbench's **Circuit parameters** section exposes the declarations. **Apply**
binds the edited values against the retained source execution; **Reset** restores
the original defaults. A successful bind starts a fresh simulation at T0 and
uses the matching concrete circuit for tests and blueprint JSON. Source/profile
changes invalidate the capture; **Recompile source** explicitly obtains a new one.

For the circuit above, saved as `parameters.factorio.ts`, the CLI can list the
declarations with a selected prototype database:

```sh
node apps/cli/dist/main.js parameters list --json --prototypes database.json parameters.factorio.ts
```

Write the following to `values.json`, using IDs from that listing:

```json
[
  { "id": 0, "value": 11 },
  { "id": 1, "value": { "type": "virtual", "name": "signal-C", "quality": "rare" } }
]
```

Then export the chosen concrete configuration:

```sh
node apps/cli/dist/main.js blueprint export --prototypes database.json --overrides values.json --output chosen.json parameters.factorio.ts
```

The same values can select the circuit tested by a separate JavaScript test file:

```sh
node apps/cli/dist/main.js test --prototypes database.json --overrides values.json parameters.factorio.ts circuit.test.js
```

The circuit source executes once for this command; each registered test starts
independently at T0 with the chosen values. A failed bind reports a circuit setup
diagnostic and does not evaluate/register the tests. See
[CLI test overrides](../testbench.md#concrete-cli-parameter-overrides) for the
test report, exit codes and source/profile path rules.

Overrides are a full snapshot against the original defaults, not a delta from
the previous binding. Omitted IDs use defaults; `[]` resets all values. IDs follow
declaration order within one execution and are not persistent identities across
source edits or dynamic executions. Listing and export are separate CLI commands
and each executes source once; neither pins the other's execution.

For a Signal override with the same type and name, omitting `quality` and setting
`quality: 'normal'` select the same ordinary Signal. Both lookup forms read its
chosen count in preview and tests; `rare` or `uncommon` select distinct Signals.
For example, an Arithmetic reading ordinary A also reads an explicitly normal A,
but not rare A. Constant filters export explicit `quality: 'normal'` for both
ordinary spellings; this is not an any-quality logistic filter. Any-quality
filtering is not a Signal parameter input.

Equivalent identities need not produce byte-identical Plan/IR representations.
Each binding still supplies its own matching plan and resolved circuit; do not
mix artifacts from different bindings or reuse earlier edited tick state.

A declaration with no hardware slot can keep its default. Explicitly overriding
an otherwise unused declaration reports `CP1001`, even if the chosen value
equals that default. The bounded native formula dependency described below is
the exception: its source override is accepted but still does not change local
hardware. Binding does not add dummy hardware to make an unused parameter
useful. A binding error produces no successful default export and does not
create the requested output file.

See [CLI options and browser controls](../blueprint-json.md#source-export-cli)
for paths, JSON/plain reporting, capture lifetime and export modes.

## Formula metadata and export modes

These modes have different purposes:

| Mode                                         | Values used                                                                                             | Result                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Ordinary compilation/export                  | Declared defaults                                                                                       | Concrete circuit and JSON, without parameter metadata |
| Apply/Reset or CLI `--overrides`             | Chosen values; omitted IDs use defaults                                                                 | Concrete circuit and JSON, without parameter metadata |
| CLI `--parameters` or **Include parameters** | Original defaults plus supported numeric/Signal metadata and bounded typed Constant/Arithmetic formulas | Native parameter-template JSON                        |

Concrete overrides and native-template export cannot be combined. The workbench
disables Apply/Reset while **Include parameters** is checked.

Native-template export supports number declarations used directly as Constant
filter counts, Arithmetic constants, Decider right-hand thresholds, Decider
constant output counts or numeric Selector select indices. Numeric originals must fit signed int32 and remain
present in the exported fields. Registered numeric expressions can additionally
produce bounded formula rows from exact or source operator Arithmetic
`left`/`right` constant operands, direct Constant filter counts, constant-right Decider thresholds,
Decider constant output counts and numeric Selector select indices, as described below. Signal declarations in
Constant filter `signal`, exact Arithmetic `first_signal`, `second_signal` or
`output_signal`, Selector select-index Signal, Selector count-output, and
concrete Decider condition left/right Signal input slots follow the separate bounded contract
below.
Symbolic section multipliers, unused declarations and conflicting originals
fail explicitly in that mode. When a typed formula is present, its physical
circuit must contain only linked Constant, Arithmetic, Decider and Selector
producers; without typed formulas, existing direct-number export support for
Decider/Selector remains unchanged. Native Signal export accepts only linked
Constant, Arithmetic, Selector and Decider producers, with Signal handles
restricted to Constant filter `signal`, exact Arithmetic first/second/output,
Selector `select.index` Signal, Selector `count.output`, and concrete Decider
condition input Signal slots. Native replacement also
affects matching concrete Signal literals in eligible Constant, Arithmetic,
Selector and Decider fields; nominal independence in local binding does not
establish independence in Factorio placement.

Before returning a native parameter template, the exporter checks the final
serialized Constant filters after all placeholder replacement. An identical
type/name/exact-quality/comparator identity repeated within one section is
refused with source-associated `CP1002`, even if counts differ or only one row
was marked. This includes collisions between a parameter row and an ordinary
concrete row. It does not sum counts or choose a surviving row. Equal final
identities in separate sections or devices do not trigger this guard; that is
an export boundary, not a claim that Factorio combines their values after
placement.

### Bounded typed native numeric formulas

A registered local numeric expression in an exact or source operator Arithmetic constant operand,
Constant filter count, constant-right Decider condition threshold, Decider
constant output count, or Selector `select` index can produce a derived native formula row. Direct
recipe ingredient amounts also fill Selector indices, Decider thresholds and
constant output counts; amount leaves inside an expression use the same bounded
renderer and shared root inventory. This is a narrow structural export, not general formula
parsing or native validation. Each Number dependency must be an owned declaration
with an explicit valid variable and no formula/dependent metadata. Each amount
leaf must be an authenticated reference owned by a declared Signal parameter;
it renders through the actual allocated `pN_iK` parent/index formula. The final
expression original is retained when an amount cannot resolve locally. No dummy
field or device is added. The native Signal gate accepts linked Constant, Arithmetic,
Selector and Decider producers; Signal handles use the exact fields described in the
bounded Signal section. General Selector formula projection remains unverified;
a bounded recipe-amount placement observation is recorded in the
[native parameter matrix](#native-parameter-matrix-capture). In the example, `Amount` also
appears in Decider conditions and output counts; the operator Arithmetic formula
occupies its separate numeric constant slot:

```javascript
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network();
input += CC(1 * A);
const output = new Network();
output += input[A] * ((amount * 2 + 3) * 5);
const gate = when(input[A] > amount && input[A] < amount * 2).then(input[A]);
output += gate;
gate.then(2 * A);
gate.then((amount + 1) * A);
gate.else(amount * 3 * B);
```

The source executes once and declares only `Amount`. Native-template export
keeps the operator Arithmetic's `first_signal: A` and `second_constant: 65`,
the final Decider thresholds 5 and 10, and output counts 2, 6 and 15. It appends
Decider formula rows for 6, 15 and 10, then the Arithmetic row for 65. Local
binding to 9 reevaluates that Arithmetic constant to 105 and the final Decider
thresholds to 9 and 18, with output counts 2, 10 and 27 and no parameter metadata
in concrete JSON; it does not rerun source or create another device. The Constant
input, Arithmetic and Decider are three separate physical devices.

In typed-formula mode, every supplied numeric `metadata.variable` must be valid
and unique. Each dependency must be an owned number declaration with an
explicit `metadata.variable` matching `[A-Za-z][A-Za-z0-9_]*`; built-ins `abs`,
`log2`, `sign`, `max`, `min` and recipe-reference names such as `p12_recipe` are
reserved. A declaration referenced only inside a typed expression is still
used and its explicit original row is exported; truly unreferenced declarations
remain errors. A dependency must not itself declare `formula` (even an empty
string) or `dependent: true`. Typed formula export requires a linked
physical circuit containing only Constant, Arithmetic, Decider and Selector
producers. It
accepts finite numeric literals, including decimal/scientific values outside
int32, and registered `+`, `-`, `*`, `/`, `**` and unary-negation nodes.
The raw evaluated default must itself be signed int32 and match its physical
field; fractional or out-of-range defaults are rejected. This does not relax
declared numeric-original bounds or the local integer-destination rules.
Literal text uses the shortest round-trip decimal spelling; positive exponent
plus signs are omitted (for example, `1e+21` renders as `1e21`). This bounded
structural spelling is not a claim of complete MathExpression grammar support or
native Factorio acceptance. Output is fully parenthesized without folding or
reassociation and respects bounded node and byte limits. Repeated identical
default/formula pairs share one row across all four families. Different formulas
for the same derived original, or collision with any declared number original,
reject atomically with located `CP1002`.

Real declaration rows retain declaration order. Generated rows follow collection
order: Selector select indices first, Decider templates and recursive leaves
second, Arithmetic templates third (left then right within each template), then
Constant templates in section/filter order. This deterministic family order now
includes Arithmetic amount roots and does not promise global source order across
families and now includes Decider amount roots as well.

Generated rows are derived exporter metadata, not source declarations or new
local handles; they have no fabricated `name` or variable. Physical counts and
placement remain unchanged. Factorio may replace ordinary numeric literals
matching a parameter original as well, unlike local nominal binding. Direct
ingredient amounts and typed local expressions in exact or source operator
Arithmetic constant operands, direct Constant count slots, constant-right
Decider thresholds, Decider constant output counts and Selector numeric select
indices receive this treatment;
symbolic multipliers and derived expressions in other slots remain unsupported.
Native formula projection maps source `**` to native
`^` and fully parenthesizes both operands and the expression tree. Division and
power formulas are only structurally projected: the pinned generic
MathExpression grammar lists `/` and `^`, but this feature has no Factorio
formula evaluation or placement evidence. In TypeScript, `^` still means
bitwise XOR. Opaque formula strings remain opaque.

#### Formula-only dependency example

`Amount` is referenced only by a typed formula here. Export still retains its
declared original row (`5`) followed by the derived row (`10`); the only
physical count remains `10`. Binding Amount to 7 changes that count to 14, and
reset restores 10. No dummy device or physical count of 5 is introduced. These
rows are structural native-template output, not evidence that Factorio accepts
or evaluates the generated function formula.

```javascript
const amount = Param.number('Amount', 5, { variable: 'x' });
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [{ signal: Signal('virtual', 'signal-A'), value: Math.abs(amount * 2) }],
    },
  ],
});
```

#### Bounded division example

The expression DAG evaluates `amount / 2 + 3` to 8 at the default Amount of 10.
Binding Amount to 14 gives 10; binding it to 11 produces 8.5 and is rejected in
this integer Constant-count slot. The generated native row retains the same
tree as `((x / 2) + 3)` with original 8; this is structural export, not a claim
that Factorio has accepted or evaluated this formula.

```javascript
const amount = Param.number('Amount', 10, { variable: 'x' });
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: Signal('virtual', 'signal-A'), value: amount },
        { signal: Signal('virtual', 'signal-B'), value: amount / 2 + 3 },
      ],
    },
  ],
});
```

#### Bounded finite-literal example

Finite literals may be fractional or exceed int32 inside a registered expression.
With Amount 10, `amount * 0.5 + 1` has raw default 6 and binds to 8 at Amount 14;
Amount 11 produces 6.5 and is rejected by this integer Constant-count slot. The
large intermediate `(amount + 2147483648) - 2147483647` has raw default 11 and
remains eligible for native projection because its final value is signed int32.
The generated formulas are `((x * 0.5) + 1)` and
`((x + 2147483648) - 2147483647)`; physical defaults remain 10, 6 and 11.
This is structural export, not a claim that Factorio accepts or evaluates either
formula.

```javascript
const amount = Param.number('Amount', 10, { variable: 'x' });
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: Signal('virtual', 'signal-A'), value: amount },
        { signal: Signal('virtual', 'signal-B'), value: amount * 0.5 + 1 },
        {
          signal: Signal('virtual', 'signal-C'),
          value: amount + 2147483648 - 2147483647,
        },
      ],
    },
  ],
});
```

#### Bounded power example

`**` follows JavaScript-number semantics in the local DAG. With Amount 3, the
two derived Constant counts are 10 and 8; binding Amount to 4 produces 17 and 16. The native template keeps the physical defaults and writes derived rows
using native `^` syntax: `(((x) ^ (2)) + 1)` and `((2) ^ (x))`. This is a
bounded structural projection, not evidence that Factorio accepts or evaluates
these formulas.

```javascript
const amount = Param.number('Amount', 3, { variable: 'x' });
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: Signal('virtual', 'signal-A'), value: amount },
        { signal: Signal('virtual', 'signal-B'), value: amount ** 2 + 1 },
        { signal: Signal('virtual', 'signal-C'), value: 2 ** amount },
      ],
    },
  ],
});
```

A user-returned final placement export for a separate Constant-only generated `(x * 2)` case records
normal virtual A=9 and B=18 at Amount=9 ([Factorio 2.1.21 fixture](../../fixtures/blueprint-exchange/factorio-2.1.21/generated-number-formula-placed.txt)).
This is one bounded native placement observation: current mods were unspecified,
save/reopen was not observed, and the export has no `wires` field, so it says
nothing about wired layouts. It does not validate other generated operators,
functions, formula slots, versions or mod configurations. A later, separately
scoped native parameter matrix is recorded below.

The generic MathExpression reference in the
[pinned Factorio 2.1.21 API input](../../tools/factorio-api/fixtures/2.1.21/runtime-api.json)
documents `+`, `-`, `*`, `/`, `^`, parentheses, and the built-ins `abs`, `log2`,
`sign`, `max` and `min`.
The typed exporter supports registered nested `+`, `-`, `*`, `/`, `**`, unary
negation, and calls to `abs`, `log2`, `sign`, `min` and `max` under the
argument and slot restrictions documented above. This is not a general parser
for the referenced grammar. In TypeScript,
`^` is bitwise XOR, not exponentiation; only the private native projection
translates registered `**` nodes to `^`. Explicit native `formula` metadata
remains opaque: local binding does not parse or evaluate it.

### Bounded native Signal export

Factorio 2.1.24 import/re-export retained the tested Constant, Arithmetic,
Decider and Selector parameter fields across four blueprints: 17 devices and
9 wires, including weighted values, copied and constant Decider branch outputs,
Arithmetic `.as(parameter)` chains, numeric originals, formula-only dependencies
and formula metadata. This verifies serialized retention of those cases;
parameter-dialog substitution, formula evaluation and placement were not tested
by that collection.

A separate generated blueprint was placed in Factorio 2.1.24 with two selected
ID parameters and Count set to 4. All 19 devices and 11 wires survived. Its
eight tested numeric fields became 4 or 104: Constant counts, an Arithmetic
operand, a Decider threshold and both branch counts, and two Selector indices.
The generated `count+100` formula therefore evaluated in those tested fields.
A shared ingredient became `iron-plate` in Constant and Selector; for the absent
ingredient the game removed the Selector index field while keeping the device
and its wires. This is replacement/placement evidence for these specific cases.
It does not establish editing, reopening, arbitrary quality substitution or
general ingredient quantity/property rules. The formula-only `2*x+3` result
was 11, but its requested x=4 had no independent hardware marker.

#### Native parameter matrix capture

The [sanitized placed blueprint](../../packages/compiler/src/fixtures/native-parameter-matrix-placed.blueprint.json)
and its [provenance](../../packages/compiler/src/fixtures/native-parameter-matrix-placed.provenance.json)
record a Factorio 2.1.24 capture with the listed base and Space Age mods. The
fixture contains 39 devices and 18 wires and preserves the game's captured
positions. For an `engine-unit` item root whose third ingredient is `pipe` × 2,
the direct amount field changed from its captured original 3 to 2; the composed
`(p0_i3 * x) + 3` field changed from 6 to 11 with the captured control `x = 4`.
Each value was present in six stored fields: a Constant count, Arithmetic
`second_constant`, Decider threshold and both constant branches, and Selector
`index_constant`.

For `concrete`, whose third ingredient is fluid `water` × 100, direct/composed
values 4 and 7 stayed at their whole originals. For `iron-gear-wheel`, whose
third ingredient is absent, values 5 and 8 likewise stayed at their whole
originals. Across the six rows this is 12 changed and 24 retained numeric
fields. The capture also stores `engine-unit` Constant occurrences at rare,
normal and legendary qualities with normal selected in the root marker. These
are observations of the captured configuration, not general quality
substitution behavior.

Three raw Constant Section multipliers (900001, 900002, 900003) remained stored
as captured. Their formula annotations are provenance only: native export of
symbolic Section multipliers remains unsupported; local Number-parameter and
numeric-expression binding of multipliers is supported. The matrix establishes these stored
field values and this import/reconstruction case; it does not establish
combinator ticking, circuit output, editing, save/reopen, other recipes,
versions, mods, slots or general formula syntax.

The native exporter supports concrete item, fluid, or virtual Signal defaults,
including non-normal qualities, when their parameter handles occupy Constant
filter `signal`, exact Arithmetic `first_signal`, `second_signal` or
`output_signal`, Selector select-index Signal or Selector count-output slots.
For example,
`Param.signal('Material', Signal('iron-plate'))`
and `Param.signal('Coolant', Signal('fluid', 'water', 'normal'))` use the same
bounded path as a virtual Signal. When quality capability is available, the
selected provider validates the default and each fixed-quality use. A bare
handle keeps the complete source default; `withQuality(...)` overrides only
that use's quality. Source runs once and retains each complete concrete default
for ordinary local binding. Native export allocates the first
free `parameter-0` through `parameter-9` name, reserving names already present in
eligible Constant rows, Arithmetic `first_signal`, `second_signal`, and
`output_signal` fields, Selector `select.index_signal`, and Selector
`count.count_signal`, and emits an ID parameter with the declaration label
and normal-quality `=` condition. The concrete source default is neither
persisted as a native placement default nor used to constrain the namespace
selected when placing the template.

For default-free Signal templates, the private native placeholder uses the
`item` namespace because the bundled prototype set provides `item:parameter-N`
identities. Native JSON omits the `type` field for these item Signals. This
placeholder is an export detail: it does not become a source default or change
the namespace and quality chosen for local test bindings.

#### Native editor formula-retention capture

The [sanitized template](../../packages/compiler/src/fixtures/native-formula-retention-template.blueprint.json),
[placed blueprint](../../packages/compiler/src/fixtures/native-formula-retention-placed.blueprint.json)
and [provenance](../../packages/compiler/src/fixtures/native-formula-retention.provenance.json)
record one Factorio 2.1.24 capture with `base`, `elevated-rails`, `recycler`,
`quality` and `space-age` all at 2.1.24. The imported template, both
owner-confirmed editor snapshots (including reopen), and held blueprint after
placement had equal documents. All five Number rows remained: `x = 17`,
formula-only `y = 700001` with `2*x+3`, transitive `z = 700003` with `y*2`,
formula `7` with original 700007, and the explicit formula `((x * 2) + 3)` with
original 37. The `y` original was metadata only; it did not appear in the
Constant's physical counts.

After the owner confirmed the parameter dialog again and placed with `x = 4`,
the one-Constant blueprint stored normal virtual Signal counts A=4, B=7, C=11,
D=4, E=22 and F=913579. These are the captured x, formula-seven, typed numeric
expression, ordinary literal, transitive formula and unchanged-anchor roles.
The ordinary literal also started at 17, so this capture observes native global
replacement in that field. The owner confirmed the actual dialog; the capture
automation did not observe a confirm/cancel event. This is limited to the listed
version/mods and stored values: it does not establish world save/reload,
arbitrary formula grammar, cycle/error behavior, or local evaluation of opaque
formula strings. Local nominal binding remains separate: an input binding does
not rewrite an equal ordinary literal, and explicit formula metadata stays
opaque locally.

Constant example (requires the selected environment's existing Constant
provisioning capabilities):

```ts
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const material = Param.signal('Material', Signal('item', 'iron-plate', 'rare'));
const coolant = Param.signal('Coolant', Signal('fluid', 'water', 'normal'));
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: channel, value: 5 },
        { signal: Signal('virtual', 'signal-C'), value: 13 },
        { signal: material, value: 7 },
        { signal: material.withQuality('legendary'), value: 8 },
        { signal: Signal('copper-plate'), value: 17 },
        { signal: coolant, value: 11 },
        { signal: Signal('fluid', 'crude-oil'), value: 19 },
      ],
    },
  ],
});
```

If repeated contributions are needed in a parameter template, separate the
same final identity into different sections to pass this guard:

```javascript
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({
  sections: [
    { filters: [{ signal: channel, value: 5 }] },
    { filters: [{ signal: channel, value: 13 }] },
  ],
});
```

This only avoids a same-section identity collision; it does not promise how
Factorio combines the rows after the parameter is selected.

Mixed Constant/Arithmetic example:

```javascript
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = CC(2 * Signal('virtual', 'signal-A'));
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: channel, value: 5 },
        { signal: Signal('virtual', 'signal-C'), value: 13 },
      ],
    },
  ],
});
output += Arithmetic({
  left: input[Signal('virtual', 'signal-A')],
  operation: 'add',
  right: 3,
  output: channel,
});
```

Selector index/count example:

```javascript
const index = Param.signal('Index', Signal('virtual', 'signal-A'));
const countOutput = Param.signal('Count output', Signal('virtual', 'signal-B'));
const input = new Network();
const selected = new Network();
const counted = new Network();
selected += Selector({ input, operation: 'select', index });
counted += Selector({ input, operation: 'count', output: countOutput });
```

The two placeholders target `index_signal` and `count_signal`, respectively.
The select index Signal supplies a numeric count from the Selector input; it
does not rename the selected output. The count output Signal names the result
that receives the number of distinct non-zero input Signals. This example is
structural only; native Factorio selection and placement remain pending.

Mixed Constant/Decider replacement example:

```javascript
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Constant({ sections: [{ filters: [{ signal: channel, value: 5 }] }] });
output += Decider({ condition: input[A] > 0, outputs: [input[A]], elseOutputs: [2 * A] });
```

Concrete local binding is nominal: overriding `channel` changes the Constant
filter to the selected Signal, while the literal `A` in the Decider remains A.
Native parameter projection instead replaces the matching concrete identity in
the linked Decider's `first_signal`, `second_signal`, `outputs[].signal`, and
`else_outputs[].signal` fields as well as the authenticated Constant slot. This
is structural output only; it does not claim Factorio import or placement
behavior.

The Constant example allocates `parameter-0` through `parameter-2`; the mixed
examples replace virtual A with the private item placeholder `parameter-0` in
native output (whose JSON omits the item type). Local binding still uses the
source's original virtual A default. Every matching eligible occurrence is
replaced—including ordinary concrete Constant rows, Arithmetic Signal fields,
Selector `index_signal`/`count_signal` fields, and concrete Decider condition
and then/else output fields—while counts and unrelated
circuit fields remain intact. Native metadata
is based on normalized source identity, not the local nominal handle. A local
override to B changes only marked `channel` slots; an ordinary equal A row/input
and concrete Decider fields stay A under local binding. The concrete source default remains the local
binding default; a generic native ID row does not promise which namespace/name
is selected at placement. Repeated uses of one handle are supported, but
distinct handles with the same normalized original are not. Any eligible
concrete field with the same name but a different namespace or quality is
ambiguous and rejects with a located error. Names from all matching eligible
Constant, Arithmetic, Selector and linked Decider Signal fields reserve the
shared `parameter-0` through `parameter-9` pool.

When replacement would make two rows in one section identical, native template
export refuses before emitting JSON even though each concrete occurrence is
eligible for replacement on its own. Replacements across separate sections or
devices remain representable; no native aggregation rule is inferred.

This slice accepts direct Constant filter Signal slots, exact Arithmetic
`first_signal`, `second_signal` and `output_signal` slots, Selector select-index Signal slots, Selector count-output
slots, concrete Decider condition input Signal slots, copied Decider output
Signal slots, and weighted Decider constant-output Signal slots, in circuits
whose producers are linked Constant, Arithmetic, Selector or Decider producers;
any physical Entity must be linked to its producer. A
Decider condition accepts a Signal parameter only as a concrete left or right
`Network[parameter]` input. A copied Decider output accepts a Signal parameter
only through a readable selection such as `outputs: [input[channel]]`; a
weighted constant output row also accepts a Signal parameter in its Signal slot,
such as `3 * channel` or `amount * channel`. A Signal parameter may
select an Arithmetic read as `input[channel]`; a bare handle is not an operand
or destination. Numeric
Selector index parameters and formulas keep their existing numeric path.
Quality names absent from the selected provider when it exposes quality capability,
virtual wildcards, source defaults named `parameter-N`,
placeholder-pool exhaustion, unused declarations, other unlinked producer
families, and Signal handles in any other native slot
reject atomically with located `CP1002`. No general native replacement, formula
evaluation, or broader native acceptance is implied. A prior user-reported
Factorio 2.1.21 placement example (mods unspecified) showed matching Constant
rows with counts 5 and 13 after replacement. In a separate Factorio 2.1.23
import/re-export checkpoint, identical same-section placeholder rows instead
retained only the last row. The latter evidence motivated this conservative
export refusal; the differing observations do not establish behavior for all
versions, qualities or mods. The older placed export contained no parameter
metadata and was not an independently run game gate. At that checkpoint,
item/fluid placement and selection, Arithmetic or Selector Signal placement,
parameterized save/reopen, other qualities or native roles, and browser/mobile
behavior remained unverified. The later 2.1.24 capture below covers only its
listed non-Constant quality occurrences and `.stackSize` fields; it does not
establish arbitrary quality substitution or editing/save-reopen behavior.

A later import/re-export check in Factorio 2.1.23 retained all 11 devices across
four generated cases after correcting the private placeholder namespace to
`item`. Complete control behavior, parameter metadata and wires survived,
including the four direct placeholder roles, rare/uncommon Constant filters,
concrete Arithmetic output shadowing and numeric formula text. Device positions
were snapped by the game. This confirms import retention for those cases, not
formula evaluation, placement, dialog selection or arbitrary quality
substitution. A separate Factorio 2.1.24
[stack-size/quality capture](../../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json)
records nine exact non-Constant quality occurrences across Arithmetic, Decider
and Selector fields, plus direct/composed `.stackSize` results in its listed
native slots. That capture does not establish arbitrary quality replacement or
editing/save-reopen behavior.

When the compilation has a selected prototype profile, native parameter export
also checks the final item, fluid and virtual Signal references in Constant
filters, Arithmetic operands/outputs, Selector index/count fields, and linked
Decider conditions and then/else outputs. Supported virtual wildcards are
recognized without requiring them to appear in the profile. An omitted native
Signal type is checked as an item; an explicitly supplied quality is checked
only when the profile includes quality data. If fluid, virtual-signal or quality
data is unavailable, that specific check is skipped. `CP1002` identifies a
reference that is not present in the selected profile; this profile-scoped check
is not a claim that the Signal or quality cannot exist in another mod set or
Factorio version. Without a selected provider export retains its structural-only
behavior. The check does not cover arbitrary raw Entity JSON or prove Factorio
import, placement or runtime acceptance.

Complete metadata example; requires trusted canonical Constant authority:

```ts
const input = Param.number('Input', undefined, { variable: 'x' });
const result = Param.number('Result', 111, { formula: '2*x+3', dependent: true });
const output = new Network();
output += CC(result * Signal('virtual', 'signal-A'));
```

Native export recognizes the `x` reference in `Result.formula` and retains the
automatically chosen `Input` original and variable metadata, even though `Input`
has no hardware slot. The emitted formula text remains exactly `2*x+3`. This
dependency is for native metadata only: local binding and simulation still use
`Result`'s original value 111 and do not evaluate the formula. Binding `Input`
to another number is accepted as a source parameter override but leaves the
local output at 111; binding `Result` can change the local output.

Native export performs a bounded, read-only scan of explicit formula strings
using the documented Factorio `MathExpression` grammar. A recognized identifier
adds its uniquely declared numeric `metadata.variable` owner to the native
dependency set, transitively, while preserving declaration order and exact
metadata text. Unknown variable names remain opaque leaves. Unknown functions or
syntax make the whole formula opaque to dependency analysis and are preserved
unchanged; no partial references are inferred. If a reachable identifier has
multiple numeric owners, export reports a located `CP1002` at the referring
formula. This scan does not evaluate formulas or validate Factorio cycle/runtime
semantics. Only dependencies proven by this bounded analysis are retained as
source binding context without a hardware slot; unrelated or opaque automatic
declarations remain subject to unused-binding validation and may be refused
with `CP1001`. Metadata is snapshotted; later changes to its input object do not
change the declaration.
`{}` means no metadata; explicit false and empty strings are preserved. Unknown
keys, present `undefined`, wrong field types, accessors and custom inherited
records are rejected.

## Restrictions

Parameter handles and derived expressions are opaque configuration values, not
JavaScript numbers, booleans, Signal handles or loop bounds. Derived values may
be retained in locals, arrays, objects and return values, but may only be
consumed in exact Arithmetic numeric constant slots, as the numeric operand of a
source Arithmetic operator with one readable circuit operand, direct Constant
filter count/multiplier slots, as the right numeric threshold in an exact
Decider, fluent `when`, or `IF` condition, or a Selector `select` numeric index
described above. `.stackSize` from an owning Signal parameter is available in
the listed Constant, Arithmetic, Decider, and Selector numeric slots. Do not use
derived expressions for pure numeric modulo,
shifts or bitwise operations, ordinary JavaScript comparisons, truthiness,
coercion, other property access, parameter keys, other Constant fields, qualified wildcard
output products, other
Selector fields, negated conditions, or Section scaling. Direct number-parameter
circuit comparisons remain supported where listed above. A Signal parameter is
accepted as an Arithmetic input only as `readableNetwork[signalParameter]`; it
does not by itself select a circuit value.
Internal host numeric-expression APIs and opaque native formula metadata are
separate from locally evaluated source expressions.

Binding a fractional Constant multiplier preserves its configuration but does
not enable sparse simulation of non-unit multipliers or grouped sections;
the [Constant model boundary](constant.md#rich-sections-and-simulation-boundary)
still applies. Omitted ordinary Signal quality means normal, not any quality.

Malformed declarations report source diagnostics such as `CL1050` or `CP1000`;
unsupported binding/native export can report `CP1001` or `CP1002`. Operator
instrumentation is not a hardened sandbox; JavaScript truthiness is not a valid
way to obtain a parameter's default. Compiler/simulator tests and JSON output
verify the implemented model, not native formula, replacement or placement behavior.

See also [Signal](signal.md), [Decider](decider.md), [Constant](constant.md),
[Selector](selector.md) and the [embedding parameter APIs](../native-objects-deciders-and-parameters.md#descriptor-based-local-binding).

## Recipe ingredient references in Constant filters and Arithmetic inputs

The provisional `ingredient(index)` API derives opaque `.signal` and `.amount`
slots from an existing Signal parameter. The index is zero-based in the owning
compilation's normalized prototype-provider recipe array; it is not a Factorio
formula ingredient index. A finite safe-integer value, owning number parameter,
or registered numeric expression in the exact Constant count domain can weight
an authentic derived `.signal` in either order. An authentic `.amount` can also
be used as the count in a weighted Constant row, with a concrete Signal, owning
Signal parameter, or owning ingredient `.signal` as its selection. Both forms
pass through aliases and ordinary row collections to CC/Section:

```typescript
const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const selectedSignal = Param.signal('Selected signal', Signal('item', 'iron-gear-wheel'));
const direct = recipe.ingredient(0).amount * Signal('virtual', 'signal-A');
const reversed = Signal('item', 'iron-plate') * recipe.ingredient(1).amount;
const parameterized = recipe.ingredient(0).amount * selectedSignal;
const rows = { direct, nested: [reversed, { parameterized }] };
const fallback = Section({ active: false, group: 'fallback' }, rows);
const output = new Network();
output += CC(1.5 * fallback);
```

The equivalent exact Constant template spells out the same filter rows:

```typescript
const recipe = Param.signal('Recipe', Signal('item', 'modded-gear-wheel'));
const selectedSignal = Param.signal('Selected signal', Signal('item', 'iron-gear-wheel'));
const output = new Network();
output += Constant({
  sections: [
    {
      active: false,
      group: 'fallback',
      multiplier: 1.5,
      filters: [
        { signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(0).amount },
        { signal: Signal('item', 'iron-plate'), value: recipe.ingredient(1).amount },
        { signal: selectedSignal, value: recipe.ingredient(0).amount },
      ],
    },
  ],
});
```

Bind the same captured source execution locally through the existing APIs:

```typescript
const recipeDeclaration = listSourceCompilationParameters(compilation).find(
  ({ label }) => label === 'Recipe',
);
if (recipeDeclaration === undefined) throw new Error('Missing Recipe parameter');
const bound = bindSourceCompilationCircuit(compilation, [
  { parameter: recipeDeclaration.parameter, value: Signal('item', 'modded-gear-wheel') },
]);
```

The weighted shorthand accepts the same finite safe-integer values, owning
number parameters, and registered numeric expressions as exact Constant filter
counts. Concrete counts use the same signed-int32 normalization. An ingredient
`.amount` may serve directly as a count or as a leaf in a bounded numeric
expression in that final count slot. Expressions use the existing `+`, `-`,
`*`, `/`, `**`, unary minus, and registered `Math.abs`, `Math.log2`,
`Math.sign`, `Math.min`, and `Math.max` operations. For example:

```typescript
const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const scale = Param.number('Scale', 2, { variable: 'scale' });
const count = recipe.ingredient(2).amount * scale + 3;
const output = new Network();
output += CC(count * Signal('virtual', 'signal-A'));
```

The item quantity 2 binds locally to count 7. Here is a complete Section example
with independent item and fluid recipe roots:

```typescript
const itemRecipe = Param.signal('Item recipe', Signal('item', 'engine-unit'));
const fluidRecipe = Param.signal('Fluid recipe', Signal('item', 'sulfuric-acid'));
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const itemCount = itemRecipe.ingredient(2).amount * 2 + 3;
const fluidCount = fluidRecipe.ingredient(2).amount * 2 + 3;
const rows = { item: itemCount * A, nested: [fluidCount * B] };
const section = Section({ active: true, group: 'amounts' }, rows);
const sectionAlias = section;
const output = new Network();
output += CC(sectionAlias);
```

Local binding produces count 7 for the item row. The fluid row retains its own
allocated final-expression original; binding never substitutes a leaf original
or raw fluid quantity and then performs arithmetic on it. If any required leaf
is absent or unresolved, that whole expression also retains its own original.
Direct amount counts keep their existing parent/index original. Aliases of one
expression root share its final original; independently constructed roots are
allocated separately. These expressions are accepted in Constant filter counts,
Arithmetic numeric inputs, Decider numeric thresholds and constant then/else
counts, and Selector Select numeric indices. Recipe-amount expressions in Section
multipliers, other Selector roles, wildcard/Network selections, and calculations
on a finished weighted row remain unsupported. Local binding does not require a native variable name; native
export of a count expression with Number dependencies requires every owning
Number parameter to declare a valid explicit `metadata.variable`. Export does
not invent variable names.

When local binding selects a recipe with no ingredient at an index, a filter
whose derived `.signal` is absent is omitted before its count is evaluated. The
device, section, neighboring filters and circuit topology remain. A present
derived Signal resolves to the provider's actual item or fluid identity. An
amount-only filter, an ordinary Signal paired with `.amount`, or an ingredient
`.signal` paired with its `.amount` uses the actual quantity for an item
ingredient. Arithmetic numeric inputs use the same item resolution. For fluid,
absent, or unresolved amount roots they retain the corresponding direct or
whole-expression immutable original that native export writes. Raw prototype data still reports
fluid quantities such as water=100; that value is not substituted for an
unresolved native formula. If the selected ingredient Signal is absent, the row
is removed before a count from that or another parent is evaluated.

Direct amount originals and final expression originals are selected once per
source build by the existing unused signed-int32 allocator. It reserves
declared and automatic number originals, concrete numeric slots, resolved
expression results and other derived originals. Repeated direct uses of one
parent/index share a value; aliases of one expression root share another value.
Neither original is a new source parameter: only the parent `Recipe` and
declared Number parameters are listed, required, or bindable. Amount-only uses
create no extra device or ingredient-ID row. Arithmetic amount inputs configure
the existing Arithmetic device and share the same direct or final-expression
original when a root is also used by Constant. Binding, reset, and export reuse
the captured values; source does not rerun.

This exact Constant count example uses the third effective ingredient:

```typescript
const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [{ signal: Signal('virtual', 'signal-A'), value: recipe.ingredient(2).amount }],
    },
  ],
});
```

Bind `Recipe` to `Signal('item', 'engine-unit')` and local binding uses the
captured item amount 2. Binding it to `Signal('item', 'concrete')` selects water
at that index, so local binding retains the allocated original. Native export
emits the direct count as a dependent numeric parameter with formula `pN_i3`,
where `pN` uses the parent Signal's allocated native index and `i3` spells the
one-based formula index for source index 2. A composed count such as
`recipe.ingredient(2).amount * 2 + 3` renders the registered expression with
that same `pN_i3` leaf and receives a separate final-expression original. The
Factorio 2.1.24 [native parameter matrix](#native-parameter-matrix-capture)
covers direct and composed item formula replacement and fluid/absent original
retention in the six documented stored fields. The local source bridge also
accepts these bounded amount expressions in exact and source operator Arithmetic
numeric inputs. Other numeric slots and general formula evaluation are outside
that capture; this is not a general property API.

## Recipe ingredient Signal in Selector select-index

The exact source form `recipe.ingredient(index).signal` is also accepted as the
Signal value of `Selector({ operation: 'select', index })`. Its index uses the
same zero-based, effective ingredient order as local Constant binding. This
example declares only the recipe root; the derived ingredient Signal is not an
independent parameter:

```javascript
const recipe = Param.signal('Recipe');
const A = Signal('virtual', 'signal-A');
const input = new Network();
const selected = new Network();
input += CC(5 * A);
selected += Selector({ input, operation: 'select', index: recipe.ingredient(1).signal });
```

The source remains default-free until a test or local binding supplies a recipe.
This case binds a provider-known recipe with no ingredient at index 1. Local
binding resolves that derived index to the Selector's numeric index `0`, so the
default `selectMax: true` picks `A`:

```javascript
test(
  'uses zero for a known absent ingredient',
  ({ network, tick, expectSignal }) => {
    const A = Signal('virtual', 'signal-A');
    tick(2);
    expectSignal(network('selected'), A).toBe(5);
  },
  {
    parameters: [{ id: 0, value: { type: 'item', name: 'iron-gear-wheel' } }],
  },
);
```

For a present item or fluid, local binding uses the provider's exact Signal
identity. An unknown recipe, missing provider, or foreign reference remains a
located error. Native parameter-template export allocates the derived leaf from
the same bounded `parameter-0` through `parameter-9` pool used by Constant
ingredient Signals. The Selector's `index_signal` points to that child ID, and
using the same leaf in Constant and Selector shares one child. Sparse ingredient
indices reserve preceding child rows. The native ID rows carry the existing
normal-quality `quality-condition`; this metadata does not impose a normal-only
local parent default or binding. Local Signal binding retains provider-valid
quality as described above. A placed capture has not established how Factorio
resolves a non-normal recipe parent through `ingredient-of`. Recipe `.amount` is
separately supported as a numeric Select index, including bounded expressions;
count-output and other Selector roles remain unsupported for these recipe-derived
values. This is local binding and structural export evidence, not a claim about
native selection, import or placement behavior.

## Native ingredient Signal export

Native source export can bind an authentic derived `.signal` to Factorio's
`ingredient-of` parameter metadata while keeping the parent as the only source
parameter. The child placeholder is available in the exact Constant filter
Signal and Selector select-index slots described above:

```typescript
const recipe = Param.signal('Recipe');
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [{ signal: recipe.ingredient(0).signal, value: 2 }],
    },
  ],
});
```

The generated `blueprint.parameters` contains the parent ID row and a derived
row like this:

```text
[
  {
    "type": "id",
    "id": "parameter-0",
    "name": "Recipe",
    "quality-condition": { "quality": "normal", "comparator": "=" }
  },
  {
    "type": "id",
    "id": "parameter-1",
    "ingredient-of": "parameter-0",
    "quality-condition": { "quality": "normal", "comparator": "=" }
  }
]
```

The Constant filter references the child ID (`parameter-1`). For a sparse use
such as index 2, metadata rows for indices 0 and 1 are emitted first as well;
they consume the same bounded `parameter-0` through `parameter-9` pool, but add
no source declarations, physical devices, or independently bindable overrides.
The private child placeholders use the item namespace even when the selected
ingredient is a fluid. Generated ID rows retain the normal-quality condition
described above; no placed capture verifies a non-normal recipe-parent selection
through these child rows.

An amount-only Constant count creates a dependent numeric parameter row with the
allocated original and exact formula `pN_iK`; it does not allocate an
`ingredient-of` child ID. If the same parent/index also uses `.signal`, that
Signal keeps its normal child ID. The native checkpoint observed unused
preceding ingredient Signal rows on initial import and placement in Factorio
2.1.23; it did not verify preservation after arbitrary edits, save, and reopen.
Generated amount rows and codec round trips are structural evidence, not a new
in-game acceptance claim. Separately, the owning Signal `.stackSize` property
is supported in the listed Constant, Arithmetic, Decider, and Selector numeric
slots as documented above; it does not extend ingredient dependencies or other
property/field combinations.

## Local numeric expressions and recipe amounts in Arithmetic, Constant and Decider slots

### Local fluent Decider threshold

This complete example binds a local expression through a fluent Decider builder.
It reuses existing hardware and captures the final branch configuration
(including the `.else` appended after attachment). This Number declaration
omits a native variable, so it is not an input to typed native formulas:

```typescript
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5);
const threshold = amount * 2 - 1;
const input = new Network();
const output = new Network();
input += CC(7 * A);
const gate = when(input[A] > threshold).then(input[A]);
output += gate;
gate.else(1 * A);
```

The default threshold is 9; binding Amount to 3 changes it to 5. Binding uses
the retained source execution and does not rerun this code. The equivalent
`IF(condition, then, else)` and exact `Decider` forms accept the same right-hand
threshold. Parameterized materialized forms require trusted canonical Decider
authority. Direct number parameters keep the existing native export rules
across these forms. Native numeric-template export can retain bounded formula
metadata for derived Decider output-count rows when the dependency rules below
are met. This is structural export, not Factorio evaluation evidence.

### Local Decider output-count expression

This complete source uses nested output containers, a concrete Signal, and an
unqualified wildcard. Each expression is captured once and reevaluated from the
retained source execution on bind:

```typescript
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Count', 2, { variable: 'x' });
const next = amount + 1;
const input = new Network();
const output = new Network();
output += IF(input[A] > 0, [next * A, amount * 2 * ANYTHING], {
  fallback: next * EVERYTHING,
});
```

The defaults are 3, 4 and 3; binding Count to 5 produces 6, 10 and 6. The
native typed-formula exporter records these expressions in existing parameter
metadata. Its bounded projection is structural evidence, not proof of Factorio
formula evaluation or placement.

This complete example uses only two physical devices. The derived value is
evaluated locally into the source operator's Arithmetic constant input; it adds
no expression hardware. With its explicit variable, the existing bounded native
formula exporter can also project this captured slot as metadata. That projection
does not establish Factorio formula evaluation:

```ts
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const input = new Network();
const output = new Network();
input += CC(3 * A);
const scaled = (amount + 1) * 2;
output += input[A] + scaled;
```

At T0 the output is 0; with the default 5 it is 12 at T1 and 15 at T2. Binding
Amount to 9 gives 0, 20 and 23 at those ticks. Reset restores the original
default snapshot. Native formula projection for this operator capture is
structural metadata only; local binding continues to use the registered numeric
DAG and never evaluates native formula strings.

This complete source example also uses one physical Constant. The count
expression is evaluated locally, while a bound non-unit multiplier remains a
concrete configuration and keeps the existing simulator limitation:

```ts
const amount = Param.number('Amount', 5);
const factor = Param.number('Factor', 2);
const scale = Param.number('Scale', 2);
const output = new Network();
output += Constant({
  sections: [
    {
      multiplier: scale * 0.5,
      filters: [{ signal: Signal('virtual', 'signal-A'), value: (amount + 1) * factor }],
    },
  ],
});
```

The default is multiplier 1 and count 12. Binding Amount to 9, Factor to 3,
and Scale to 3 produces multiplier 1.5 and count 30 without changing the
Constant or its topology. Non-unit multiplier simulation remains unsupported
(`FC1003`/Unknown), and native numeric-template export rejects this program
because its symbolic multiplier is outside the supported formula slice. A
derived count in a supported slot retains its dependency originals without a
direct physical use, but still requires explicit native variables and direct
leaf metadata; neither result claims Factorio formula semantics.
