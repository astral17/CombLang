# Selector

[Documentation](../README.md) · [Network](network.md) · [Combinator](combinator.md) · [Constant](constant.md)

Select a Signal by rank or count distinct input Signals with an exact
SelectorCombinator. Structural Selector Entity construction is a different API.

## Signatures

```text
Selector({ input, operation: 'select', selectMax?, index? }) -> SelectorCombinator
Selector({ input, operation: 'count', output }) -> SelectorCombinator
Selector(prototype, configuration?) -> structural Entity
```

In an Entity/provider context, exact computation requires trusted canonical
`entity:selector-combinator` authority in the
[prototype environment](../prototype-environment.md); a missing base is an error.
With no Entity context or prototype resolver, the same source supports profile-free
Selector computation without a linked Entity. Exact configuration is semantic
source data, not raw Blueprint JSON. A structural selector Entity does not
automatically gain a computation model.

## Parameters and model

| Field       | Accepted value and default                                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`     | Required readable Network or `pair(red, green)`; not a scalar selection.                                                                                             |
| `operation` | Required exact `'select'` or `'count'`; no computation default.                                                                                                      |
| `selectMax` | Select only; boolean, defaults to true.                                                                                                                              |
| `index`     | Select only; safe-integer number, current-source Signal, local numeric expression, or a direct recipe ingredient `.amount`/expression containing one; defaults to 0. |
| `output`    | Count only; required current-source Signal, no default.                                                                                                              |

In the implemented model, input colors are summed by Signal identity first;
zero totals disappear. Select sorts the remaining counts descending for selectMax
true or ascending for false, using canonical Signal identity as its deterministic
tie-breaker. Index is zero-based. A negative or out-of-range index emits an empty
bus. A numeric safe-integer index normalizes to signed int32.

A Signal index reads that Signal's combined input count as the index; it is not
the selected output Signal and is not excluded from ranking candidates. Missing
index Signal means count 0. A missing recipe ingredient `.signal` selection
clears the native index Signal, whose canonical numeric index is 0. A numeric
`.amount` index has different semantics: an unresolved amount retains its
immutable numeric original. Count emits the number of distinct non-zero combined
Signals on its configured output, not the sum of their values; empty input gives
zero (absent on the sparse bus).

The pinned local Factorio 2.1.21 runtime API documents native defaults of
`operation: "select"`, `select_max: true`, `index_constant: 0`, and
`index_comparator: "="`. Source import applies these only when the fields are
absent on an existing `control_behavior` object. It accepts an absent comparator
or the exact value `"="`, which normalizes to the existing index model and is
omitted from reconstructed source and native export. The original lossless
document retains its omissions and any explicit equality field. A present null
or wrongly typed field, both index fields together, or a non-equality comparator
remains an import error. `count_signal` never implies Count when `operation` is
absent; Count still requires an explicit operation and output signal.

Each constructor adds one device and one tick from its input. It reads without
consuming the Network owner. The result supports [Combinator](combinator.md)
placement, output attachment and two output lanes; pair colors must fit the
same input connector. There is no output-Signal field on select: the chosen
Signal retains its identity and count.

## Select and count example

Complete source. In a prototype-enabled workbench/embedding host, supply trusted
canonical Selector authority. The tests exercise that linked path; a profile-free
host without Entity/provider context can also run this model:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const TOTAL = Signal('virtual', 'signal-T');
const input = new Network();
const maximum = new Network();
const minimum = new Network();
const count = new Network();
input += CC(5 * A, 2 * B, 7 * C);
maximum += Selector({ input, operation: 'select' });
minimum += Selector({ input, operation: 'select', selectMax: false, index: 0 });
count += Selector({ input, operation: 'count', output: TOTAL });
```

Four devices: one Constant and three Selectors. T0 and T1 outputs are empty;
at T2 maximum has C = 7, minimum has B = 2, and count has TOTAL = 3.
The select defaults are true/0; count has no default output Signal.

## Signal index and two colors

Complete independent source with the same context-dependent Selector prerequisite:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const INDEX = Signal('virtual', 'signal-I');
const red = new Network<R>();
const green = new Network<G>();
const output = new Network();
red += CC(5 * A, 3 * B, 1 * INDEX);
green += CC(4 * C, 1 * INDEX);
output += Selector({ input: pair(red, green), operation: 'select', index: INDEX });
```

Three devices. At T2 the combined INDEX count is 2; descending candidates are
A = 5, C = 4, B = 3 and INDEX = 2. Index 2 emits B = 3, not INDEX.
This deterministic ranking is the current simulator contract, not independent
native tie-breaking conformance evidence.

## Numeric parameter index

A registered number expression can supply a local Select index. This complete
source also retains the parameter at a direct Selector index, which is required
if the optional native-template exporter is to emit a formula row for `rank + 1`:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const rank = Param.number('Rank', 0, { variable: 'x' });
const input = new Network();
const directOutput = new Network();
const nextOutput = new Network();
input += CC(5 * A, 3 * B, 1 * C);
directOutput += Selector({ input, operation: 'select', selectMax: false, index: rank });
nextOutput += Selector({ input, operation: 'select', selectMax: false, index: rank + 1 });
```

Three devices. At T2 with the default, the direct index selects C = 1 and the
derived index 1 selects B = 3. Binding Rank to 1 changes those indices to 1/2,
selecting B = 3 and A = 5. Binding reuses the captured source execution. The
native-template exporter can structurally represent the derived index formula.
Factorio 2.1.24 captures also record recipe-amount formulas and a composed
`.stackSize` formula in selected `index_constant` fields; see the [native parameter
matrix](parameters.md#native-parameter-matrix-capture) and [stack-size capture](../../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json).
Those observations cover their exact stored fields, not this `rank + 1` example
or general Selector formula evaluation.

## Recipe ingredient amount index

A direct ingredient amount or a registered numeric expression containing amount
leaves can fill the existing Select `index` slot. This complete source uses the
same parent and ingredient index in two separate Selectors to show that the
Signal and numeric roles remain distinct:

```ts
const recipe = Param.signal('Recipe', Signal('item', 'engine-unit'));
const input = new Network();
const signalOutput = new Network();
const amountOutput = new Network();
const expressionOutput = new Network();
signalOutput += Selector({ input, operation: 'select', index: recipe.ingredient(2).signal });
amountOutput += Selector({ input, operation: 'select', index: recipe.ingredient(2).amount });
expressionOutput += Selector({
  input,
  operation: 'select',
  index: recipe.ingredient(2).amount * 2 + 3,
});
```

The default item recipe resolves the amount to 2, so the numeric indices are 2
and 7. Binding the Recipe to a fluid ingredient, an absent ingredient, or a valid
unresolved recipe retains the direct amount's original and the expression's
final original. The compiler does not use a fluid's raw quantity or calculate
the expression from an unresolved leaf. If the selected ingredient Signal is
absent, that Selector clears its index Signal while the numeric Selector keeps
its original. Both configurations reuse one source execution and preserve their
three physical Selectors.

Native-template export represents direct amounts with the owning parent formula
`pN_iK`; expressions retain their final original and render the amount leaf by
the same parent and zero-based ingredient index. Amount-only indices do not add
ingredient-Signal child IDs. A Factorio 2.1.24 capture records the direct item
amount 2 and composed amount 11 in `index_constant`, with captured originals
retained for fluid and absent roots. This is placement evidence for those
stored indices only; it does not establish combinator ticking or general
formula evaluation. See the
[native parameter matrix](parameters.md#native-parameter-matrix-capture).

## Structural Entity overload

Fragment for a configured provider/schema host, not a standalone circuit program:

```text
Selector('selector-combinator', {
  control_behavior: { operation: 'select', select_max: true, index_constant: 0 },
}).at(4, 2)
```

This overload accepts a provider prototype short name/key/record and checked or
raw Entity configuration, verifies the selector-combinator prototype family and
returns an inert Entity. It creates no computation Producer, output Network or
simulator device by itself. Configuration validation and callable capabilities
are separate; see [Entity source API](../language-reference.md#provider--and-host-bound-entities).
The structural catalog's select default does not make exact `operation` optional.
The Factorio 2.1.21 structural catalog also documents `select.index_comparator`
and `quality-select.select_highest_quality`; these fields do not extend the exact
Selector computation API or imply simulator/native behavior for either feature.
Their documented structural defaults are `"="` and `true`, respectively; the
exact computation continues to use its existing deterministic rank/index rules.

## Restrictions

Only select/count computation is implemented. Exact `random`, `stack-size`,
`rocket-capacity`, `quality-filter`, `quality-transfer`, `quality-select` and any other operation
are rejected, even when structural schema fields exist. No `Select`, `Count`,
`Random`, `QualityFilter`, `QualityTransfer` or `Time` computation helper is
introduced by this page. Unsupported field mixtures, missing output/input,
accessors, symbols and invalid indices fail with source-aware diagnostics.

Select `index` accepts a direct number, Signal, Signal parameter, direct recipe
ingredient amount, or a registered local numeric expression; count `output`
accepts a direct Signal parameter.
An owning Signal's `.stackSize` is supported as a direct or composed expression
in the Select index. Item bindings evaluate the selected item locally, while
fluid and virtual bindings retain the whole index's allocated original. Native
formula metadata uses the owning Signal's `pN_s` value; these index cases have
bounded native evidence: the Factorio 2.1.24 [placed capture](../../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json)
records composed value 203 in the Select index. It also preserves the fixed
legendary Select-index Signal and normal Count-output Signal. These exact
stored fields do not establish general formula behavior, ticking or arbitrary
quality substitution.
`selectMax` stays concrete. Local binding and opt-in native-template export
have different supported subsets; see
[Param](parameters.md#supported-fields).
Related: [Signal](signal.md), [pair inputs](../language-reference.md#both-colors-input-views),
[exact/structural reference](../language-reference.md#provider--and-host-bound-entities)
and [Testbench](../testbench.md#executable-files).
