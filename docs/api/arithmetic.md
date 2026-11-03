# Arithmetic

[Documentation](../README.md) · [Network](network.md) · [Combinator](combinator.md) · [Decider](decider.md)

Compute circuit counts with one ArithmeticCombinator per operation. For ordinary
authored arithmetic, use source operators: they are the recommended form and
infer each device from its operands. `Arithmetic({...})` remains supported as a
low-level exact configuration form for precise configuration, imports, and
embedding.

## Signatures

Source forms, not an importable TypeScript library declaration:

```text
left OP right -> ArithmeticCombinator
Arithmetic({ left, operation, right, output }) -> ArithmeticCombinator
```

| Operator | Exact operation |
| -------- | --------------- |
| `+`      | `add`           |
| `-`      | `subtract`      |
| `*`      | `multiply`      |
| `/`      | `divide`        |
| `%`      | `modulo`        |
| `**`     | `power`         |
| `<<`     | `left-shift`    |
| `>>`     | `right-shift`   |
| `&`      | `bit-and`       |
| `\|`     | `bit-or`        |
| `^`      | `bit-xor`       |

This table concerns circuit operands. When both operands are ordinary JavaScript
values, normal JavaScript evaluation applies and creates no hardware.
In particular, `count * Signal` is a [constant row](constant.md#cc-rows), not an
Arithmetic device.

## Parameters and outputs

Exact `Arithmetic` requires all four keys, with no defaults or extra keys:

| Field           | Accepted source value                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `left`, `right` | Finite safe-integer number, local number expression, concrete or parameter-selected readable Network selection, readable Network/Combinator/pair, or `Each(source)`. |
| `operation`     | One canonical operation name from the table, not the operator character.                                                                                             |
| `output`        | A current-source Signal handle, or `Each` / `EACH`.                                                                                                                  |

A bare readable Network, Combinator or pair operand means Each. `Any`/`Anything`
and `All`/`Everything` are not Arithmetic operands. Concrete selections and Each
participate in the existing wildcard compatibility checks; they are not arbitrary
JavaScript numeric values. Safe-integer constants are normalized to signed int32.

These source-constructor requirements are separate from native blueprint
import. The pinned local Factorio 2.1.21 API documents a default `"*"`
operation, numeric operands of `0`, and red/green Signal-network masks that
default to both colors. Import applies those defaults only to absent fields in
an existing `arithmetic_conditions` object; missing Signal-mask flags default
independently to `true`. `output_signal` remains required. Missing behavior
envelopes, explicit malformed values, mixed signal/constant operands, masks on
constant operands, unknown fields and selected host Networks that are
unavailable remain refusals. The original lossless JSON keeps its omissions;
reconstructed source and native export write the normalized values explicitly.
The pinned schema and synthetic regressions document the import subset; they do
not constitute a new native Factorio capture.

An exact numeric constant operand may also be a local expression formed from
owning number parameters and finite numbers with `+`, `-`, `*`, `/`, `**`, unary
`-`, and the registered Math functions listed in [Param](parameters.md).
The existing registered numeric DAG evaluates its default and each binding; the
result must be a safe integer before the existing int32 normalization.

Source operators accept readable circuit operands, including a parameterized
Signal read such as `input[channel]`, and one direct number parameter or
registered numeric expression in either input position. For example,
`input[channel] * gain` and `(gain + 1) * input[A]` each create one physical
Arithmetic device; the numeric expression is resolved as its constant input
and adds no device. Two parameter-selected reads also form one device, for
example `input[leftChannel] - input[rightChannel]`. Two numeric parameter values still form a local numeric
expression without hardware. A bare Signal, wildcard token, output row,
Condition or Section is not a readable circuit operand. The physical operator
set above applies here, including modulo, shifts and bitwise operations; their
device semantics remain distinct from the smaller local numeric DAG operator
set.

The same local numeric expressions are accepted in exact `Arithmetic.left` and
`right`, direct Constant filter-count and multiplier slots, and the other fields
listed in [Param](parameters.md). Captured expressions in exact or operator
Arithmetic constant operands can also produce bounded native formula metadata
when their numeric dependencies have valid explicit variables. This projection
is structural export, not evidence of Factorio formula evaluation. Parameter-free
JavaScript operators retain their normal behavior.

For an operator expression, an explicit output selection takes priority. This
includes `.as(SIGNAL)` and a concrete destination binding such as
`output[B] += expression` or `expression.to(output, B)`. Otherwise, if either
normalized operand selects Each, the output is Each. If neither operand selects
Each, the left nonnumeric Signal selection wins; if the left operand is numeric,
the right Signal selection wins. This includes a Signal selected through
`readableNetwork[channel]`. Numeric parameters and registered numeric
expressions remain numeric operands. A bare Network, pair, or whole primary
combinator output acts as an Each operand; inference does not recover an earlier
device's concrete label through that Network.

A physical `ArithmeticCombinator` supports `.as(SIGNAL)` and `.as(EACH)` to bind
its existing output and return the same handle. It also accepts a `Param.signal`
handle in `.as(...)` for that same output slot; the parameter must belong to the
current source compilation session. This does not add a device or tick, and the
bound Signal continues through downstream input and output inference. `.as(EACH)`
requires an Each input operand. Aliases and helpers that retain the physical
Arithmetic type can use these methods too. A conflicting prior output binding
is rejected. Anything/Everything tokens are not Arithmetic output selections.
`.as(...)` is not available on Decider, Constant, Selector, Entity, Network, or
pair values, and annotating a value as `Network` does not recover a physical
handle. See [Signal parameter output bindings](parameters.md#default-free-arithmetic-output-signal-slot)
for the separate test-binding interface. Writable `destination[EACH]` remains
unsupported.

## Hardware and methods

Each executed circuit operation creates one physical device, even when written
inside a larger expression. Parentheses and operator grouping determine the stages;
each stage adds one tick. Pure numeric subexpressions create no additional devices.
Keep one handle to reuse a device rather than repeating the expression.

The result supports [Combinator](combinator.md) `.at(...)`, `.to(...)` and two output
lanes. Reading its primary Network does not consume its owner; input wire colors
still must fit one input connector. A `Network` annotation exposes only the primary
Network facet, not a second output or physical methods.

Ordinary operators work without prototype profiles. Exact `Arithmetic` requires
trusted canonical `entity:arithmetic-combinator` authority from the configured
[prototype environment](../prototype-environment.md). When that base authority
is available, ergonomic arithmetic also gets a linked physical Entity. A generic
Entity or same-type modded prototype alone does not establish the exact contract.

## Operator pipeline example

Complete source; no imports or prototype prerequisites:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const gain = Param.number('Gain', 2);
const input = new Network();
const output = new Network();
input += CC(5 * A);
const doubled = input[A] * gain;
output[B] += doubled[A] + 3;
```

One Constant and two Arithmetic stages. `doubled` infers A: it is 0 at T1 and
10 at T2. The final destination binds B: it carries 3 at T1/T2 while the upstream
stage warms up, then 13 at T3. T0 is empty; pipeline delays are not compile-time
execution delays.

## Operator Each output example

Complete source; no imports or prototype prerequisites:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const C = Signal('virtual', 'signal-C');
const D = Signal('virtual', 'signal-D');
const numerator = new Network();
const divisors = new Network();
const rom = new Network();
const digits = new Network();
const quotient = new Network();
const pixels = new Network();
numerator += CC(12 * A);
divisors += CC(3 * C, 4 * D);
rom += CC(1 * A, 2 * C);
digits += CC(1 * B);
quotient += numerator[A] / Each(divisors);
pixels += (Each(rom) << digits[B]).as(EACH);
```

The first operator infers Each because its right operand selects Each. The second
does the same because its left operand selects Each; `.as(EACH)` keeps that
explicit output choice on the same device. Both output buses retain their signal
identities.

## Exact scalar example

Complete source; requires trusted canonical `entity:arithmetic-combinator`
authority. The embedding test host supplies it; configure the real prototype
environment before using this example in a workbench.

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
input += CC(5 * A);
const multiplied: ArithmeticCombinator = Arithmetic({
  left: input[A],
  operation: 'multiply',
  right: 2,
  output: B,
});
output += multiplied;
```

Two devices; output B is 0 at T1 and 10 at T2. The exact constructor adds no
extra adapter or tick compared with the equivalent bound operator expression.

## Exact Each example

Same trusted Arithmetic prerequisite; complete independent source:

```ts
const A = Signal('virtual', 'signal-A');
const B = Signal('virtual', 'signal-B');
const input = new Network();
const output = new Network();
input += CC(5 * A, 2 * B);
output += Arithmetic({ left: Each(input), operation: 'multiply', right: 2, output: EACH });
```

Two devices; at T2 output carries A = 10 and B = 4. Each retains Signal identities
rather than collapsing the bus into one number.

## Restrictions

Exact configuration is a semantic plain data record, not raw Blueprint JSON.
Missing/unknown fields, invalid operations and unsupported quantifiers fail with
source-aware diagnostics. Output binding must remain compatible with the input
wildcard shape; placement does not validate native wire reach or collisions.

Exact constant operands also accept number parameters and the limited derived
numeric expressions above; exact `output` accepts a Signal parameter. Derived
expressions in this API are additionally supported only in direct Constant
filter counts and section multipliers. These rules do not enable `input + amount`,
derived comparisons/control flow or other configuration fields; see
[Param's supported fields](parameters.md#supported-fields).
Concrete binding and opt-in numeric native-template export are different modes.
These examples
verify the implemented compiler/simulator model, not native Factorio conformance.

See also [Constant](constant.md), [Signal](signal.md),
[detailed arithmetic reference](../language-reference.md#arithmetic-combinators)
and [Testbench](../testbench.md#executable-files).
