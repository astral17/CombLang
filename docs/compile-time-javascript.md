# Compile-time JavaScript boundary

CombLang executes a synchronous TypeScript-shaped JavaScript subset during elaboration. The semantic pass is conservative preflight: the transformed runtime is authoritative when an operation's domain depends on its executed values. Ordinary JavaScript values keep ordinary JavaScript behavior; DSL values are dispatched to circuit construction.

## Supported and regression-tested

- function declarations and synchronous calls;
- `if`/conditional expressions and JavaScript short-circuiting for `&&`, `||`, and optional access;
- `for`, `for…of`, `for…in`, `while`, and `do…while`;
- arrays, plain objects, property/element reads and writes, and flat destructuring;
- ordinary numeric/string arithmetic and comparisons;
- ordinary methods named `.as`, `.to`, `.at`, `.take`, `.then`, or `.else` when the executed receiver is not a DSL handle;
- TypeScript annotations, capability types, and numeric enums erased before execution.
- Local project modules with relative, explicit `.ts` imports, named value imports,
  and named exported `const`/function declarations. Paths are project-relative,
  case-sensitive, and must stay inside the project. Reached cycles and imports
  between the circuit and test entry graphs are rejected.

Control-flow tests remain JavaScript tests; they do not describe circuit branches. A nominal circuit `Condition` such as `input > 0` is therefore rejected with `RT2024` when used directly by `if`, a conditional expression, `while`, `do…while`, or a `for` condition. Use `IF(input > 0, ...)` or `when(input > 0).then(...)` to create a decider. Ordinary values retain exact JavaScript truthiness, including unary `!` for numbers, strings, `null`, arrays, and objects.

Optional element and property-call chains remain native JavaScript and preserve nullish short-circuiting. They are not DSL invocation syntax: use a direct DSL selection or method call when the receiver is a Network or Combinator. DSL-sensitive expressions nested in an optional key or argument are still transformed, but native short-circuiting prevents them from executing when the receiver is nullish.

The generated JavaScript calls the elaboration runtime through a compiler-selected parameter name that does not occur anywhere in the source file. User bindings or references named `__dsl`, `__dsl_1`, and similar identifiers remain ordinary JavaScript and force a different bridge name; they neither shadow nor expose the runtime API.

### Local project modules

The project snapshot names its circuit and test entry files explicitly; other files
are reachable dependencies. For example:

```text
src/main.ts          circuit entry
tests/main.test.ts   test entry
lib/count.ts         shared helper
```

```ts
// src/main.ts
import { count } from '../lib/count.ts';
const output = new Network();
output += CC(count(5) * Signal('virtual', 'signal-A'));
```

```ts
// lib/count.ts
export function count(value: number): number {
  return value;
}
```

Imports must be relative and include the `.ts` extension. Only named value
imports and named `const`/function exports are supported; paths use forward
slashes, exact case, and cannot escape the project root.

The language reserves all free DSL identifiers, including `Param`. User variables, parameters, destructuring bindings, functions, classes, and enums cannot be named `Signal`, `Param`, `Section`, `Network`, `CC`, `Constant`, `Selector`, `IF`, `to`, `when`, `pair`, `Each`/`EACH`, `Anything`/`Any`/`ANYTHING`/`ANY`, or `Everything`/`All`/`EVERYTHING`/`ALL`; such a binding reports `CL1045`. Property names and methods are not free identifiers, so ordinary names such as `object.Each`, `{ All() {} }`, `object.to(...)`, and `object.then(...)` remain valid. In shorthand `{ Each }`, the property name stays ordinary while the value is the free DSL wildcard reference.

`Param.number(label[, default[, metadata]])` accepts a finite explicit default
or an omitted/`undefined` default. `Param.signal(label, Signal(...))` still
requires its concrete current-session Signal and exactly two arguments. Number
parameters are limited to direct exact Arithmetic, Constant-filter,
Decider-threshold, Decider-constant-output, and Selector configuration slots.
Selector support covers `select.index` (number or Signal) and `count.output`
(Signal); `selectMax` stays concrete. They bind to concrete NCIR or a matching
Direct Plan/ResolvedCircuit pair through host-local compilation APIs. Automatic
number allocation is restricted to fully accounted supported producer families;
see the [Param API](api/parameters.md). These source forms do not, by themselves,
add native Factorio parameter fields. Source declarations return opaque views distinct from the nominal
handles retained by the owning host. Reading, reflecting, destructuring, or
enumerating a source view is rejected with a located parameter diagnostic;
validated configuration slots resolve the view back to its original host
handle. The host-local API continues to expose declaration metadata.

This is not a security sandbox or complete parameter-flow containment.
JavaScript object truthiness (`Boolean(parameter)` and `!!parameter`) cannot be
intercepted by a Proxy, and arbitrary native callbacks may observe object
identity. Existing control-flow and arbitrary-call guards remain in force, but
must not be treated as a general sandbox boundary. Ordinary non-parameter
objects keep their JavaScript property and reflection behavior.

User function signatures are resolved by lexical symbol identity rather than name matching; a shadowing local binding never inherits an outer function's contract. Reassigned function bindings are left to executed validation. Non-optional calls carry argument provenance through aliases, object/array members, and spreads. Ordinary method receivers, getter-before-argument evaluation, spread iteration order, and direct `eval` scope are retained; this tracing does not consume the circuit-recording DSL-call budget. Optional calls, native callbacks, `super`, and private-method calls retain native invocation and may use the parameter declaration as diagnostic fallback.

Method lookup happens once, before argument evaluation, including ordinary methods named `.to`, `.take`, `.at`, and `.as`. The runtime selects the circuit operation only for a DSL receiver; ordinary objects retain their own methods, getters, and `this`. Arguments remain in their original lexical environment rather than an injected callback, including a suspended `yield` argument. Computed method calls such as `producer['to'](output)` follow the same dispatch. For DSL calls with spread arguments, arity is validated after expansion: `(input + 0).at(...coordinates).to(...destinations)` does not require a statically known array length.

Default parameter and destructuring initializers pass through the same executed DSL transform as ordinary expressions. A combinator default remains the same physical handle; a `Network` annotation exposes its primary facet without creating topology. JavaScript still decides whether a default runs and preserves left-to-right parameter evaluation, earlier-parameter references, and ordinary side effects. Function declarations plus arrows/function expressions with an untyped or DSL-relevant identifier parameter are transformed; typed primitive and zero-parameter callbacks need no function boundary. Native callback invocation and return order remain JavaScript-defined.

Numeric enums fold the side-effect-free constant subset: numeric literals, parentheses, unary `+`/`-`/`~`, arithmetic, exponentiation, shifts, bitwise operators, and references to earlier members of the same enum. Auto-numbering continues from the evaluated value, including negative values. A dynamic initializer may remain an executed expression when that member is explicit, but the following member must also be explicit; otherwise `CL1048` prevents a silently incorrect inferred value.

## Accepted with limited DSL integration

Function declarations, arrows, and function expressions accept bare
`Network` references, explicit capability types, and supported recursive unions such
as `Network | number`, `Network | undefined`, and explicit-capability variants. A
bare Network projects a Combinator's existing primary facet without borrowing or
moving it; an untyped or `any` parameter keeps the exact executed value, including a
Combinator handle. Network unions select a branch at runtime, so ordinary branches
do not create circuit views and a mismatching executed value reports `RT2015`.
Writes and consumption through a bare reference remain authoritative runtime
operations; use `Readonly<Network>`, `Ref<Network>`, or `Move<Network>` when a
narrower contract is intended. See [implicit parameters](ownership-and-multi-network.md)
for lifetime, color, warning, and alias-return rules.

- callbacks such as `.map(...)` execute normally, but their iterations do not currently add a distinct provenance frame; use an explicit loop when per-iteration diagnostic identity matters;
- ambient time and randomness are currently allowed, so builds need not be reproducible.

Ambient Promise and microtask APIs are not yet removed by the deferred hardened
sandbox. The elaboration recorder is nevertheless sealed as soon as synchronous
module execution completes. A delayed callback that attempts `input + 1`,
`CC(...)`, `new Network()`, or another DSL operation therefore reports `RT2025`
and cannot mutate the completed plan. Asynchronous ordinary-JavaScript side
effects are outside the supported compilation model and must not be relied on.

## Unsupported

- dynamic imports, re-exports, default/namespace/type-only imports or exports,
  mutable exported bindings, `import.meta`, and top-level `await`;
- `async` functions, arrows, and methods, `await`, and `for await…of`;
- asynchronous circuit generation;
- treating optional chaining as a circuit DSL operator;
- relying on full TypeScript type checking or arbitrary TypeScript emit features outside the tested syntax-erasure boundary.

This document describes compatibility, not a security boundary. See [Security model](security-model.md).
