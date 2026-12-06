# Decider

[Documentation](../README.md) · [Network](network.md) · [Combinator](combinator.md) · [Arithmetic](arithmetic.md)

Choose circuit output rows on every tick using one DeciderCombinator, not a
source-time JavaScript `if`.

## Signatures

```text
IF(condition, thenOutput, elseOutput?) -> DeciderCombinator
when(condition) -> DeciderCombinator
gate.then(output, ...) -> the same DeciderCombinator
gate.else(output, ...) -> the same DeciderCombinator
Decider({ condition, outputs?, elseOutputs? }) -> DeciderCombinator
```

`IF` takes a true branch and optional false branch. `when` creates the device
immediately; `.then` and `.else` append to their branch, returning the same handle.
Aliases see the same mutations. Neither call replaces earlier rows nor creates
another device. A false-only `when(condition).else(...)` is valid; a `when` left
without either branch is not.

## Conditions and outputs

Conditions accept comparisons `>`, `<`, `>=`, `<=`, `==`, `!=` (also strict
equality spellings), signal-to-signal/constant comparisons, `&&`, `||`, parentheses
and `!`. Safe-integer constants normalize to signed int32. Boolean normalization
does not add devices. A circuit Condition configures hardware; using it as a
JavaScript loop/if/ternary test is an error, not a runtime branch on signal counts.

Comparison operands retain their written sides. A concrete selection such as
`a[A]` is one Signal value; a bare readable Network, `Each(a)`, `a[EACH]`, or a
pair read is an Each operand with its own input mask. Each is supported on either
side. `a == b` therefore compares each matching Signal identity in `a` and `b`,
using zero when that identity is absent from one selected input. It does not form
all pairs of signals or sum either Network. Concrete-to-concrete comparisons such
as `a[A] < b[B]` remain scalar comparisons. `Anything` and `Everything` are valid
left operands only; using them on the right is a located source error.

For generated native Decider conditions, a concrete left operand compared with
Each on the right is emitted with Each first and the concrete Signal second. The
export swaps their red/green input masks and reverses the comparator (`<` with
`>`, `<=` with `>=`; equality and inequality stay the same). This native layout
preserves the written source comparison's candidate semantics. Source and IR
conditions keep their original operand order. The normalization applies only to
generated Decider export; it does not change Arithmetic behavior or rewrite raw
Entity JSON.

Factorio 2.1.24 import/re-export retained the normalized rows for all six
comparators, their separate red/green masks, rare and uncommon concrete Signal
qualities, and an unchanged Each/Each control. This verifies retention of those
tested configurations; in-game tick behavior was not measured by that probe.

```ts
const a = new Network<R>();
const b = new Network<G>();
const output = new Network();
output += when(a == b).then(a);
```

The Each condition emits candidates whose same-signal values compare true across
the two masks. A candidate present on only one side compares against zero on the
other. `Anything(input) >= input[A]` and `Everything(input) >= input[A]` retain
their special exclusion of concrete Signal A from the left candidate set.

| Output specification              | Effect                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| `input[A]`                        | Copy count to concrete Signal A.                                                      |
| `input.into(A)`                   | Explicit Each-to-concrete copy output; valid only when the final condition uses Each. |
| `2 * A`                           | Emit constant count 2 to A when that branch applies; no multiplication device.        |
| `input` or `Each(input)`          | Each output in supported condition contexts.                                          |
| `2 * EACH`                        | Constant count per active Each candidate.                                             |
| `7 * ANYTHING`                    | Constant count for the selected Anything candidate on the default input wires.        |
| `7 * EVERYTHING`                  | Constant count for each candidate on the default red + green input wires.             |
| `Any(input)` / `All(input)`       | Anything/Everything output, subject to condition compatibility.                       |
| Nested arrays or ordinary objects | Flatten values in iteration order; keys are not output Signals.                       |

Both branches keep ordered rows, including duplicates; repeated concrete Signal
rows contribute additively. All condition and copy-output sources must fit the
same two-color input connector. A count row is a finite safe integer, normalized
to signed int32; a bare number or Signal handle is not an output row.

Bare Network conditions mean Each. With Each, a concrete copy output redirects
each candidate's count into that Signal, rather than reading that selected Signal
once. Anything/Everything on the left exclude the concrete right-operand Signal
from their candidate set; Each does not. Quantifier output combinations are
restricted: for example Anything/Everything conditions cannot emit Each.
`count * ANYTHING` and `count * EVERYTHING` are unqualified constant-count rows
on the default red + green input wires; `Anything(input)` and
`Everything(input)` are copy rows with explicit input selections. A constant
Anything output remains available with an Each condition; an Everything output
remains invalid with an Each condition. See the
[selection compatibility reference](../language-reference.md#network-selections).

`input.into(A)` and `input[A]` produce the same native row when the final
condition uses Each. The explicit form also accepts `pair(red, green)` and
keeps both input masks. It is an output descriptor, so use it only in a Decider
output position; a final condition without Each is a located error. Raw
`input[A]` remains valid with non-Each conditions.

## Exact configuration and hardware

Exact `Decider` requires `condition` to be a circuit Condition. Source Boolean
conditions such as `true` are currently unsupported. `outputs` and `elseOutputs`
can be omitted, `undefined` or empty, but at least one row must exist overall.
An empty false branch is omitted from the canonical configuration. Rows use the
same source output vocabulary above, not raw Blueprint `conditions`/`outputs` JSON.

`IF` and `when` work without prototypes. Exact `Decider` requires trusted canonical
`entity:decider-combinator` authority in the
[prototype environment](../prototype-environment.md). With that authority,
ergonomic and exact forms share the linked physical Entity representation.
Parameterized materialized `when` and `IF` conditions also require that trusted
canonical authority; ordinary parameter-free forms remain profile-free.

Every device adds one tick to its inputs. The same primary/secondary output
results, placement and attachment methods are described under
[Combinator](combinator.md). Reading a source does not consume its owner.
Destination Signal binding is limited to compatible single-row branches; later
mutations are checked against the already-bound Signal and input color capacity.

## Parameterized thresholds

An owning number parameter or registered derived numeric expression may be the
right-hand threshold in an exact `Decider`, a fluent `when` builder, or `IF`.
Nested AND/OR conditions use the same rules. Binding updates the retained
configuration locally without rerunning source. A mutable builder's final
descriptor is captured, so branch rows appended after output attachment remain
part of the same physical Decider.

Complete source; requires trusted canonical Decider authority:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const amount = Param.number('Amount', 5);
const input = new Network();
const output = new Network();
input += CC(7 * A);
const gate = when(input[A] > amount).then(input[A]);
output += gate;
gate.else(1 * B);
```

The default threshold is 5; binding Amount to 9 changes the condition while
reusing the captured source execution. The final else row is retained even
though it was appended after attaching `gate`. Direct number parameters keep
their existing native export rules across exact, fluent and `IF` forms. A
registered derived threshold can also produce a native formula row in the
bounded typed-formula mode documented in the [Param API](parameters.md), when
it meets that mode's dependency and metadata requirements. This is structural
template projection only: it does not establish Factorio formula evaluation or
placement acceptance. Unsupported shapes remain a located `CP1002`.

## Recipe ingredient amounts in thresholds and counts

An authenticated `recipe.ingredient(index).amount` reference, or a bounded
numeric expression containing one, can fill an existing right-hand threshold
or constant output-count slot. The same slots work in exact, fluent and `IF`
forms. Output counts accept the same concrete Signal, fixed-quality Signal
parameter, and unqualified wildcard selections already supported for Number
expressions; qualified wildcard copies remain outside this numeric slot.
Binding resolves item amounts from the selected recipe and evaluates a whole
derived root. For a fluid, absent ingredient, or otherwise unresolved root, it
preserves that root's allocated original; it does not evaluate the expression
using a fallback leaf.

The operator form keeps the threshold, true count and false count on one
Decider:

```ts
const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const direct = recipe.ingredient(2).amount;
const limit = direct * 2 + 3;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += when(input[A] > limit)
  .then(direct * A)
  .else(limit * A);
```

The exact constructor configures the same existing numeric slots:

```ts
const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const direct = recipe.ingredient(2).amount;
const limit = direct * 2 + 3;
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Decider({
  condition: input[A] > limit,
  outputs: [direct * A],
  elseOutputs: [limit * A],
});
```

For the bundled `engine-unit` recipe, the third ingredient amount is 2, so the
local threshold and output counts are 7, 2 and 7. Reusing `direct` or `limit`
in another supported producer family shares that root's original within the
source build. Native-template export retains dependent `pN_iK` formula metadata
in the Decider fields and emits no ingredient-Signal child ID for an amount-only
root. A Factorio 2.1.24 capture records the direct item amount 2 and composed
amount 11 in the threshold and both constant output branches, with fluid and
absent roots retaining their captured originals. This is limited to those
stored fields; it does not establish combinator ticking or general formula
evaluation. See the [native parameter matrix](parameters.md#native-parameter-matrix-capture).

### Signal parameters in copied outputs

A `Param.signal` may select the Signal in a copy row when written as a readable
Network selection. The selection retains its input Network and branch row
while bindings change the copied Signal identity:

```ts
const channel = Param.signal('Channel', Signal('virtual', 'signal-A'));
const input = new Network();
const alternate = new Network();
const output = new Network();
output += when(input[channel] > 0)
  .then(input[channel])
  .else(alternate[channel]);
```

Exact `Decider`, `IF`, and fluent `when(...).then(...).else(...)` forms use the
same rule, including false-only builders. Default-free declarations require a
Signal binding in every case. Native templates support normal-quality item,
fluid, and virtual Signal IDs in these copy rows and reuse the shared
`parameter-0` through `parameter-9` pool. Weighted constant output rows such as
`amount * channel` have their own direct constant-output Signal slot described
below. Bare `channel` output values and `.as(channel)` on Deciders remain
unsupported.

### Weighted constant-output Signal parameters

A `Param.signal` can occupy the Signal side of a weighted constant output, for
example `3 * channel` or `amount * channel`. The count may be a safe-integer
literal, an owning number parameter, or a local numeric expression. Exact
`Decider` output arrays, `IF`, and fluent `when(...).then(...).else(...)` accept
these rows in either branch, including false-only builders, nested output
containers and late fluent appends. The Signal stays nominal until binding; the
selected count and Signal bind without rerunning source or changing producer
topology. The weighted value fills an existing Decider constant-output slot; it
does not read a Network or create Arithmetic. See the [complete Constant and
Decider example and test binding](parameters.md#weighted-signal-values).

Native parameter templates project the weighted Signal in the shared
`parameter-0` through `parameter-9` pool and keep the row's constant-count mask.
The template test alone is structural evidence. A separate Factorio 2.1.24
[placed capture](../../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json)
records the exact captured weighted Signal qualities and direct/composed counts
described below; it does not extend support to arbitrary placements or ticking.
Bare Signal parameters, wildcard-bound Signal parameters and `.as(channel)` on
Deciders remain unsupported.

An owning Signal's `.stackSize` can also be used in the existing numeric roles:
the right side of a comparison and the count in a weighted constant output in
either branch. Exact `Decider`, `IF`, and fluent `when(...).then(...).else(...)`
captures share the same rule. Item bindings evaluate the selected item locally;
fluid and virtual bindings retain the whole slot's allocated original. Native
formula rows refer to the owning Signal's `pN_s` value. The 2.1.24 capture
records direct value 50 in the threshold and weighted then count, and composed
value 203 in the weighted else count for its exact source and selected values.
This is bounded stored-field evidence, not a general Decider formula or ticking
claim.

### Signal parameters in condition inputs

An owning `Param.signal` may select a concrete condition operand as
`network[channel]`, on either comparison side. This works in exact `Decider`,
`IF`, and fluent `when` conditions, including a concrete Signal compared with
`Each` on the other side. One declaration can serve multiple condition slots.
Defaulted Signals use their declared value until overridden; a default-free
Signal requires an explicit binding for each case. Binding resolves the
condition locally without rerunning source or changing the physical Decider
topology.

```ts
const channel = Param.signal('Channel');
const A = Signal('virtual', 'signal-A');
const input = new Network();
const other = new Network();
const output = new Network();
output += when(input[channel] > 0).then(1 * A);
output += IF(input[A] < other[channel], 1 * A);
output += when(input[channel] < Each(other)).then(input[A]);
```

Native parameter templates accept these condition input slots for concrete
item, fluid, and virtual Signal defaults, including non-normal qualities. When
quality capability is available, the selected provider validates the source
default and any fixed-quality view. A bare handle retains its full source
quality; `withQuality(...)` overrides only that occurrence. The
parameter ID and projected condition rows are structural export results; this
does not establish in-game parameter editing or evaluation. Bare Signal
parameters, wildcard-bound parameters, `.as(channel)` on a Decider or another
non-Arithmetic value, and a bare Signal parameter used as a numeric or circuit
operand remain unsupported.

Decider constant output rows accept a direct number parameter with a concrete
Signal or the unqualified `EACH`, `ANYTHING`, and `EVERYTHING` tokens; a weighted
Signal parameter is supported for concrete Signal rows as documented above.
`ANY` and
`ALL` are aliases for the latter two. This works in exact, fluent, and `IF`
configurations, including nested output containers and rows appended after a
fluent builder is attached. Native parameter templates retain the declaration
and project its effective original count into each exact output row. An omitted
numeric default uses the source-wide automatic allocator; see the [Param
API](parameters.md) for supported families. Derived numeric output-count
expressions can bind locally and, in bounded typed-formula mode, produce native
formula metadata in those same slots. This does not establish Factorio formula
evaluation or placement. Qualified selections such as `amount * Anything(input)` and
`Anything(input) * amount` are rejected in either operand order; ordinary
compile-time counts may still use computed expressions.

`ANYTHING` output counts remain compatible with an `EACH` condition, while
`EVERYTHING` counts are rejected with an `EACH` condition even when their
parameter default is zero.

## Parameterized EACH output counts

Complete source; requires trusted canonical Decider authority. `Count` is used
only by the Decider output row:

```ts
const amount = Param.number('Count', 2);
const input = new Network();
const output = new Network();
output += Decider({ condition: input[EACH] > 0, outputs: [amount * EACH] });
```

Native-template export keeps the original count `2` and number metadata;
local binding can override it and Reset restores `2` without rerunning source.

## Derived output-count expressions

An owning number parameter can feed a registered numeric expression into the
same concrete or unqualified wildcard output slots. Expressions are evaluated
locally on bind and Reset restores the original output values. With bounded
typed-formula export enabled, these exact rows can also produce native formula
metadata when every dependency has an explicit valid variable and direct-leaf
metadata. That is structural template output. A separate Factorio 2.1.24
capture verifies placement of the specific recipe-amount forms in the
threshold and constant then/else fields described above; other numeric
expressions, roots, formula slots and native evaluation remain unverified.

Complete source; requires trusted canonical Decider authority:

```ts
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Count', 2, { variable: 'x' });
const next = amount + 1;
const input = new Network();
const output = new Network();
output += IF(input[A] > 0, [next * A, amount * 2 * ANYTHING], {
  fallback: next * EVERYTHING,
});
```

The default counts are 3, 4 and 3. Binding Count to 5 changes them to 6, 10
and 6. Derived expressions retain the existing safe-integer-to-int32 boundary.
Qualified selections such as `Anything(input)` and `Everything(input)` remain
invalid operands in either order; expression times `Each(input)` or
`input[A]` remains arithmetic or a located refusal, never an output row.

## Parameterized Anything and Everything output counts

Complete source; requires trusted canonical Decider authority. The number
parameter appears in both branches and the aliases normalize to the same
unqualified wildcard output rows:

```ts
const amount = Param.number('Count', 2);
const A = Signal('virtual', 'signal-A');
const input = new Network();
const output = new Network();
output += Decider({
  condition: input[A] > 0,
  outputs: [amount * ANYTHING],
  elseOutputs: [ALL * amount],
});
```

Native-template export keeps Count = 2 and projects it to the normal
`signal-anything` and else `signal-everything` rows. Local binding changes both
rows; Reset restores 2 without rerunning source.

## Compact example

Complete source, profile-free:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const input = new Network();
const output = new Network();
input += CC(6 * A, -2 * B);
output += IF(input[A] > 5 && input[B] < 0, [input[A], 1 * C], { fallback: 7 * C });
```

Two devices. At T1 the input seen by the Decider is still empty, so C = 7;
at T2 its true branch emits A = 6 and C = 1. T0 is empty.

## Fluent mutation example

Complete source, profile-free:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
input += CC(6 * A);
const gate = when(input[A] > 3);
const alias = gate;
const appended = alias.then(input[A]).then(1 * B);
appended.else(9 * B);
output += gate;
```

Two devices, not one per method call. At T1 B = 9; at T2 A = 6 and B = 1.
`gate`, `alias` and `appended` refer to one physical Decider. Repeating a branch
call appends rows; calling it without any output specification is invalid.
After attachment, inspect `output` in tests: the old primary Network aliases can
be marked moved when merged into that destination. This does not clone or replace
the physical Decider handle used for mutation.

## Exact example

Complete source; requires trusted canonical `entity:decider-combinator` authority:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const input = new Network();
const output = new Network();
input += CC(6 * A, -2 * B);
output += Decider({
  condition: input[A] > 10,
  outputs: [input[A], 2 * C],
  elseOutputs: [input[B], 3 * C],
});
```

Two devices. The condition stays false: at T2 output B = -2 and C = 3, with A = 0.
The concrete copy and constant rows remain separate ordered output entries.

## Each redirection example

Complete source, profile-free; implemented per-candidate model, not a reduce helper:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const input = new Network();
const output = new Network();
input += CC(10 * B, 20 * C, -5 * D);
output += when(input != 0).then(input[A], 1 * A);
```

Two devices. Three non-zero candidates emit 10 + 20 - 5 plus three constant
contributions, yielding A = 28 at T2. No new reduce or advisory syntax is implied.

## Restrictions

Missing branches, incompatible wildcard outputs, invalid counts, too many input
colors and a multi-row branch after destination Signal binding are errors.
Exact records reject extra fields, accessors, symbols, cyclic/sparse containers
and unsupported leaves before creating a device. Exact Boolean Conditions and
new Each/reduce helpers are not available.

Source parameter capture and host-only native export have a narrower supported
subset than concrete conditions; see
[Blueprint parameters](../native-objects-deciders-and-parameters.md#blueprint-parameter-values).
Do not infer Worker/copy metadata or native conformance from these model examples.
Related: [Constant rows](constant.md#cc-rows), [Signal](signal.md),
[detailed Decider reference](../language-reference.md#decider-combinators) and
[Testbench](../testbench.md#executable-files).
