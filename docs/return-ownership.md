# Returned Network ownership

Executed functions may return ordinary JavaScript values containing owned Networks. Arrays, flat or nested objects, shared subobjects, and cycles remain JavaScript containers; the runtime changes only the Network handles whose ownership crosses the function boundary.

## Two-stage return boundary

`inspectReturnValueGraph` snapshots own data-property edges of arrays and plain objects without invoking getters. It records every handle occurrence, including repeated slots, and can rebuild only containers reverse-reachable from a replaced handle. Property descriptors, prototypes, sparse arrays, symbols, integrity state, shared aliases, and cycles are preserved.

`returnOwnedValue` applies the ownership policy to that graph:

1. Treat Combinator, Network, pair, pair-selection, and concrete NetworkSignal values as opaque handles rather than traversable objects.
2. Reject pair views with `RT2020`; they are read-only connector selections and cannot carry ownership.
3. Validate a concrete selection from recorder-owned state; allow it by identity only when its Network owner is outside the returning frame and its borrow token remains live.
4. Preserve an unchanged transparent caller alias without treating it as callee-owned.
5. Validate every other Network through the current function ownership frame.
6. Reject two transferred handles backed by one `NetworkOwnershipState` as an `RT2012` double move.
7. Charge every planned Network transfer against the DSL budget.
8. Only after every charge succeeds, move ownership and rebuild the affected containers.

The ordering is intentional. A caught validation or budget failure cannot leave the caller with a partially moved return value. Combinator handles remain unchanged; their primary/secondary output connections have independent Network ownership state.

## Explicitly typed Network returns

An explicit `Network` or `Readonly<Network>` return uses a narrower single-value policy. An executed Network is checked against an optional `R`/`G` requirement; an executed Combinator supplies its existing primary Network facet. No reserved return Network or extra topology is created. Every other value reports `RT2022` at the return expression.

The ownership layer transfers a Network created or moved into the current function to the caller with a fresh generation. A transparent alias from a bare `Network` parameter is returned at its existing generation without a transfer; `Readonly<Network>` also creates a read-only caller view after an owned transfer succeeds.

An explicit `Readonly<Network>` return of a live readonly Network owned at top level or by an active ancestor function instead creates a fresh nominal readonly view with the same ownership, generation, color, name and declaration. The source view is validated before creating the alias. Only the returning frame's borrow linkage is omitted from the new view; the parameter itself still expires, and an ancestor's borrow linkage remains until that ancestor's own return boundary. No ownership move, permanent owner lock, logical Network, hardware or tick is added. The original owner may write after the call's borrows end; consuming or moving it invalidates old returned aliases at later use.

This is not a general escape rule: owned `Network` returns cannot promote readonly inputs; Ref views, pair and wildcard selections, locally owned selections, selections backed by a borrow created in the returning frame, and expired parameter closures retain their existing checks. A concrete selection backed by an externally owned Network may cross a function return by identity, including inside a plain object or array. An ancestor borrow may pass through a nested callback only while that ancestor remains active. Every later read still checks ownership generation and borrow lifetime. This never transfers or unlocks the backing Network.

```ts
const IRON = Signal('item', 'iron-plate');
const inventory = new Network();
const selections = [IRON].map((signal) => inventory[signal]);
const output = new Network();
output[IRON] += selections[0] * 2;
```

The selection graph preserves aliases to the same Network. Returning an external selection adds no ownership transfer; a later move or expired borrow still invalidates its subsequent use.

## Traversal boundary

Only arrays and objects whose prototype is `Object.prototype` or `null` are traversed. Maps, Sets, class instances, functions, accessors, and prototype properties stay opaque ordinary JavaScript. Supporting one of those categories requires an explicit language contract rather than incidental enumeration.
