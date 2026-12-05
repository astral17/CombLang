# Import a blueprint as editable source

Blueprint source import turns one supported native blueprint JSON document—or
its Factorio exchange string—into literal CombLang source. The result is
verified by ordinary source compilation and a structural native-JSON round trip
before it can replace the source editor. Import is intentionally narrower than
the full blueprint format: unsupported roots, compiler-owned topology, and
unrepresentable values are refusals. Representable ordinary Entity configuration
is preserved even when the checked schema catalog cannot validate it.

## Web workbench

1. Under **Prototype environment**, wait for the selected environment to be
   validated. The workbench selects the bundled environment by default; use
   **Load prototype JSON** for a different modpack. The importer needs a trusted
   exact trusted `entity:<native-name>` profile for every device in the
   blueprint. The four canonical combinators use specialized profiles; other
   physical Entities use their exact ordinary Entity profile.
2. Paste one blueprint JSON document or one unwrapped Factorio exchange string
   into **Paste blueprint JSON or a Factorio exchange string**. Do not add a
   code fence or alter the exchange marker and payload.
3. Choose **Convert to source**. The panel displays only a verified generated
   TypeScript preview. Refusals show the native JSON field path and, where
   available, a separate generated-source location; blocked imports have no
   partial source to apply.
4. Review the preview, then choose **Replace source…** and accept the separate
   confirmation. Only then does the workbench replace the current source editor
   contents. It compiles that source through the normal workbench path; the
   circuit test draft is left unchanged.

Source and test drafts are stored independently per browser tab and survive a
reload when tab storage is available. The pasted import input and its one-use
verified preview are not saved as either draft. Editing the input or source,
changing the selected prototype profile, or losing/restarting the compiler
Worker invalidates the preview; convert again before replacing the source.

Conversion verification, applying the preview, and Factorio compatibility are
different things. Verification means that the generated source compiles in the
selected environment and agrees with the imported JSON for the supported
structural subset. Applying is a separate, confirmed editor replacement.
Neither operation runs Factorio or proves native game acceptance or electrical
behavior. Verification compares the complete normalized set of supported circuit
and copper wire edges against the resolved source topology and native JSON
re-export.

Generated `Network` declarations cover the configured semantic inputs and
physically participating circuit destinations. Single-file CLI and web imports
can reuse a device's output as a typed Network, for example
`const net1: Network<R> = e1;`. They can also declare a red/green tuple when
both outputs qualify independently. The device is declared before its output
Networks and their readers. Feedback, shared writers, and components with
ambiguous endpoints retain explicit Network constructions. Portable project
import also retains explicit Network constructions.

Verification checks every
physical entity and supported circuit and copper edge. The reported
`networkCount` counts circuit components; copper connections do not create
Networks.

## CLI import

The CLI accepts exactly one UTF-8 file containing a blueprint JSON document or
a Factorio exchange string:

```sh
node apps/cli/dist/main.js blueprint import [--json] [--omit-placement] [--reroute-circuit-wires] [--output <source.factorio.ts> | --output-project <new-directory>] [--prototypes <database.json>] [--prototype-identity <id>] <blueprint-file>
```

For example, import an existing JSON file or a file containing the exchange
string into a new source file, then check that file in the same prototype
environment:

```sh
node apps/cli/dist/main.js blueprint import --prototypes database.json --output imported.factorio.ts blueprint.json
node apps/cli/dist/main.js check --prototypes database.json imported.factorio.ts
node apps/cli/dist/main.js blueprint import --prototypes database.json --output imported-exchange.factorio.ts blueprint.exchange
node apps/cli/dist/main.js check --prototypes database.json imported-exchange.factorio.ts
```

The default preserves exact positions, directions, and wire edges. Single-file
CLI import accepts two independent options:

- `--omit-placement` leaves positions and directions to automatic placement.
  The source still binds the original wire edges.
- `--reroute-circuit-wires` lets the exporter choose red and green wire edges.
  Import verifies the same devices, configurations, and connected groups of
  terminal connectors for each color. Copper edges remain exact.

The options can be combined. If verification fails, the importer returns no
source. Verification of rerouted wires is structural and does not establish
native wire reach in Factorio. The browser uses the default fidelity mode, and
the CLI rejects both options with `--output-project`.

For a complete source project, use `--output-project` with a directory that does
not already exist. This mode requires an explicit `--prototypes` provider and
accepts the same raw JSON and exchange inputs. It writes `main.factorio.ts`, a
`comblang.json` manifest pinned to that provider, and digest-backed native
Decider assets when an entity has more than 1,024 ordered condition rows. The
source calls `Decider.fromAsset(...)` with the imported red and green input
Networks; native row order, lane masks, output rows, physical placements,
connections, and supported header metadata are retained. The command stages and
reopens the project through the CLI check pipeline, claims the destination
directory exclusively, copies the verified source and assets, then publishes
`comblang.json` last. The destination filesystem must support hard links for
manifest publication. A process stopped during publication can leave an
incomplete directory without a manifest. Existing destinations are refused
without being changed.

```sh
node apps/cli/dist/main.js blueprint import --json --prototypes database.json --output-project imported-project blueprint.exchange
node apps/cli/dist/main.js check --json --project imported-project/comblang.json
node apps/cli/dist/main.js blueprint export --json --project imported-project/comblang.json --output imported.json
node apps/cli/dist/main.js blueprint export --json --exchange --project imported-project/comblang.json --output imported.exchange
```

This opt-in route uses larger, explicit codec and ordered-Decider budgets than
ordinary source import. It remains bounded by a 64 MiB decoded document and
emitted project asset, 5,000,000 JSON nodes, 256 MiB of decoded strings and
ordered retained data, 200,000 condition rows, 2,000 output rows, and 100,000,000
validation work units. Ordinary `blueprint import` keeps its existing limits and
source-file output behavior. With `--json`, project mode emits one compact
success or failure report rather than embedding the generated source or asset
contents.

Add the same `--prototype-identity <id>` to both commands when pinning an
identity. The selected trusted Entity replay context must contain exactly one
profile for the exact base key of each imported family. A modded same-type name,
missing profile, or ambiguous profile is not a substitute.

Without `--output`, plain mode writes only generated source to stdout and does
not create a file. Its reported source path is virtual; it is based on the
resolved input path with `.factorio.ts` appended. With `--output`, the CLI
resolves that destination path and creates it exclusively, so an existing file
is never replaced. On success, `--json` writes one report envelope containing
`ok`, the source snapshot, correspondence, verification counts, diagnostics,
and (when `--output` was used) the output path. On failure it reports the error
and diagnostics without a source snapshot. The envelope is a report, not a
source file; do not pass it to `check`.

Native JSON diagnostics keep paths such as
`$.blueprint.entities[0].control_behavior.operation`. A related generated-source
location is reported separately when one exists; a virtual source path does not
mean that a file was written. A refused or failed import never publishes
partial generated source. CLI and web import recognize the exchange marker after
leading whitespace and accept surrounding spaces or line breaks. The Base64
payload itself remains strict: embedded whitespace, invalid padding and corrupt
compressed data are rejected. JSON text is passed unchanged, and a malformed
exchange string is not retried as JSON. The encoded-input size limit includes
surrounding whitespace.

## Supported source subset

The importer has specialized decoders for the four canonical combinators and a
profile-backed path for ordinary physical Entities. Ordinary support is limited
to the exact native prototype and the construction, configuration, placement,
and callable connector capabilities in its selected trusted profile. It does
not infer profile data from a familiar prototype type or preserve unsupported
topology by guessing. The links describe source APIs; they do not imply that
every field of the native blueprint format can be reconstructed.

| Family                          | Imported form and important limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Constant](api/constant.md)     | Native `constant-combinator` / trusted key `entity:constant-combinator`. Omitted `control_behavior` yields the native empty defaults (`isOn:true`, no sections); when behavior is present, its `sections` wrapper is required and its inner `sections` array may be omitted to mean zero sections. Absent `is_on` defaults to `true`. Dense section and filter indices remain ordered, contiguous and 1-based. A fully valid Constant with sparse filter slots is supported only when it has no incident native wire; it is emitted as a raw structural Entity with its configuration and placement preserved, creates no semantic producer, and reports that simulation is unavailable. Sparse Constants with incident wires remain unsupported. Absent section `active` and `multiplier` default to `true` and `1`; present values and section group are retained. Each filter needs a concrete Signal quality; an omitted Signal `type` is accepted as `item`. A non-empty `import_from` string is retained as `importFrom` source metadata and re-exported, but does not affect circuit counts or local simulation. |
| [Arithmetic](api/arithmetic.md) | Native `arithmetic-combinator` / trusted key `entity:arithmetic-combinator`. Inside a present `arithmetic_conditions`, absent operation defaults to `*`; each absent constant operand defaults to `0`; absent Signal masks and omitted red/green flags default independently to `true`. Explicit output is required. Both signal and constant forms, masks on constants (including implicit zero), malformed present values, selected missing host Networks, and unknown fields remain refused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [Decider](api/decider.md)       | Native `decider-combinator` / trusted key `entity:decider-combinator`. Explicit ordered condition groups, true-output rows, and supported else-output rows. Omitted native condition/input masks default to both colors; omitted comparator, grouping connector, right-hand constant, copy-count mode, and output masks use their documented Factorio defaults. Constant operands/outputs with explicit masks cannot be converted to source. An empty explicit else branch or a configuration with no output rows is refused. Constant-count wildcard outputs support `Each`, `Anything`, and `Everything`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [Selector](api/selector.md)     | Native `selector-combinator` / trusted key `entity:selector-combinator`. The pinned local Factorio 2.1.21 API documents absent `operation` as `"select"`, absent Select `select_max` as `true`, absent index fields as numeric index `0`, and absent `index_comparator` as `"="`. Import applies those defaults only to absent fields on an existing `control_behavior`; it accepts an absent or exact `"="` Select comparator and normalizes equality away. Count is never inferred from `count_signal` and still requires an explicit `operation: "count"` plus `count_signal`. Non-equality comparators, malformed present values, both index fields, newer operations, and unknown/cross-operation fields are refused.                                                                                                                                                                                                                                                                                                                                                                                              |

Ordinary Entity configuration uses the checked form
`Entity(name, configuration)` when the selected prototype's Blueprint schema
accepts the complete fragment. Otherwise, representable configuration uses the
bounded raw form `Entity(name, { raw: configuration })`. Raw preserves unknown,
newer, and schema-invalid fields exactly; it records a structural round trip and
does not claim Factorio accepts those fields. Manual checked `Entity` source still
validates against the selected schema. Identity, placement, and topology remain
on their compiler-owned paths and are never taken from the raw object. Raw or
checked configuration does not grant physical wire authority: each endpoint
must still resolve through its exact trusted profile and callable connector
mapping. Both forms retain false, zero, empty strings, arrays, nested objects, and special property
keys. Source generation enforces the same byte and cancellation budgets for
either form, and numbers that are not exactly representable by the source
compiler are refused at their native JSON path.
Nonempty imported configuration objects and arrays are emitted on multiple
lines with two-space indentation. Empty containers and scalar values stay
compact; property order, escaping, values, and computed keys remain intact.
Physically wired endpoints are mapped only through the exact selected profile's
native connector IDs and an existing callable attachment capability. One
ordinary Entity produces no semantic producer unless the source language
constructor itself creates one; in particular, an imported Lamp is one
physical Entity and zero producers.

Root `blueprint.parameters`, legacy per-entity connection shapes, unsupported
native fields, and endpoints without an exact profile mapping remain unsupported.
By default, supported top-level wire tuples retain their complete normalized
undirected edge set, including redundant circuit edges and copper connections. A refusal does
not publish partial source. Verification is a source-compiler and structural
native JSON round trip; it does not establish Factorio runtime acceptance or
electrical behavior.

For Deciders, constant-count wildcard outputs support `Each`, `Anything`, and
`Everything`. Unmasked rows import as `count * EACH`, `count * ANYTHING`, or
`count * EVERYTHING`. A native input mask on any constant row is preserved
during decode but refused at that row's JSON path because no approved source
spelling represents it. Copy-count wildcard rows retain their explicit red,
green, or both-wire input selection.

Arithmetic recognizes only the explicit native operators `+`, `-`, `*`, `/`,
`%`, `^`, `<<`, `>>`, `AND`, `OR`, and `XOR`.

The pinned local Factorio 2.1.21 API documents absent Arithmetic `operation` as
`"*"`, absent numeric operands as `0`, and absent `first_signal_networks` /
`second_signal_networks` as both colors selected. Each missing `red` or `green`
flag in a present mask also defaults to `true`. Import applies these defaults
only inside a present `arithmetic_conditions` object; it does not infer a
missing `control_behavior` or `arithmetic_conditions` envelope. Signal/constant
mixed forms, explicit masks on constants (including an otherwise implicit zero),
both-false masks, malformed present values, unknown fields and selected missing
host Networks remain located refusals. `output_signal` stays required. The
original lossless input retains its omissions, while canonical source and native
export spell the normalized configuration explicitly. These local API-backed
regressions are not a new native Factorio capture.

Every entity needs an explicit exactly representable x/y position. An omitted
native `direction` defaults to north (`0`), and generated source writes that
value explicitly as `.at(x,y,0)`; a present direction must be an exactly
representable integer from 0 through 15. Placement objects with extra coordinates
are outside the subset. Wires must use the supported top-level four-value tuples
`[entity_number, connector, entity_number, connector]`, with endpoints that the
selected trusted profile can resolve. Legacy per-entity connections,
object-shaped wire data, unknown outer fields, partial entity inventories, and
unrepresentable edges are not silently discarded. Every supported top-level
wire tuple is checked as part of the complete normalized edge set. Retained-only
metadata notices do not mean that metadata appears in source.

Signal `type` can be omitted for item Signals and defaults to `item`; this is
not, by itself, an import error. Explicit concrete qualities are retained where
the family accepts them. Constant filters require an explicit quality; an
omitted quality can represent any quality and is not inferred to mean `normal`.
Constant section indices remain contiguous and 1-based. Dense filter indices
retain semantic Constant import and remain ordered and contiguous. A valid
sparse filter layout is retained losslessly as raw native configuration only
for an isolated Constant; its `control_behavior` is not simulated by the source
compiler. Any incident wire makes that structural fallback unsupported because
the physical output cannot be attached to a named source Network. These are
structural import/export guarantees and do not establish native Factorio
acceptance or runtime behavior.
For an existing Selector `control_behavior`, absent `operation` defaults to
Select, absent `select_max` to `true`, and absent `index_constant` plus
`index_signal` to numeric index zero. An absent `index_comparator` or exact `"="`
uses the existing equality semantics and is omitted from reconstructed source
and native export. The retained lossless input still records every omission and
explicit equality value. Count is never inferred from `count_signal`; it needs
an explicit `operation: "count"` and `count_signal`, and refuses every
Select-specific field including `index_comparator`. Present null/wrong types,
both index fields, non-equality comparators, and unknown fields remain refusals.
For Deciders, omitted first/second Signal-network masks default each color to
`true`; absent comparator defaults to `<`, absent `compare_type` to `or`, and
absence of both `second_signal` and `constant` means constant `0`. An omitted
output `copy_count_from_input` defaults to `true`; copied output networks default
to both colors. When copying is false, an omitted output constant defaults to `1`.
Defaults apply only to absent fields: explicitly present null, wrong types, invalid
enums/ranges, unknown keys, and unsupported shapes are still refused. These
import defaults are independent of the source API's `.at(...)` default direction.
Wildcards and family-specific masks remain subject to the exact decoder rules
above: do not infer support from a field merely being present in a Factorio schema.
Some negative-zero values cannot round-trip through native JSON
serialization—for example Constant multipliers, Decider constants, and numeric
Selector indices—and are refused rather than normalized to zero.

The local Factorio 2.1.21 runtime API describes Constant `enabled` and section
`active`/`multiplier` fields. Separately, the returned Factorio 2.1.23
import/re-export checkpoint omitted the true Constant enabled flag, true section
active flags and unit multipliers. The importer therefore supplies `true` for
absent `is_on`/`active` and `1` for an absent multiplier only; explicit false,
zero and finite fractional values are kept. Present null or wrongly typed values
remain refusals. This is a tested native export normalization for that
checkpoint, not a promise about every Factorio version or mod configuration.

Books, upgrade planners, and deconstruction planners may be handled as opaque
documents by the exchange codec, but they are not source-import roots. The
structural `Entity` API, a modded prototype with a familiar device type, and a
new Selector operation do not become source-importable just because a schema or
prototype entry exists. Selector input red and green lanes are represented
separately even when one or both are unwired; configured isolated devices are
also allowed and can produce an unused-output warning. Circuit wire tuples
attach outputs to source Networks, then physical binds reconstruct every
supported circuit and copper edge. Copper binds use the exact native contacts
authorized by the selected trusted profiles and do not create source Networks.
These are structural reconstruction rules, not claims about native electrical
behavior.

## Minimal supported document

This complete, uncompressed blueprint JSON document contains one configured
but unwired Constant. An empty wire list is valid here: configuration and
placement can be reconstructed without inventing a connection. The source
compiler may warn that the Constant output is unused; that warning does not
remove the device.

```json
{
  "blueprint": {
    "entities": [
      {
        "entity_number": 1,
        "name": "constant-combinator",
        "position": { "x": 0, "y": 0 },
        "direction": 0,
        "control_behavior": {
          "is_on": true,
          "sections": {
            "sections": [
              {
                "index": 1,
                "active": true,
                "multiplier": 1,
                "filters": [
                  {
                    "index": 1,
                    "name": "signal-A",
                    "type": "virtual",
                    "quality": "normal",
                    "comparator": "=",
                    "count": 5
                  }
                ]
              }
            ]
          }
        }
      }
    ],
    "wires": []
  }
}
```

### Generated source for the minimal example

This is the exact generated CombLang source for the Constant-only document:

<!-- prettier-ignore -->
```ts
const e1 = CC(Section(5 * Signal("virtual","signal-A","normal"))).at(0,0,0);
```

For one nonempty default Constant section the generator can use weighted rows
in CC(Section(...)). Other configurations use Constant with default fields
omitted. Section order, filter order and non-default settings remain intact.

The example is structurally checked by the runtime's ordinary import pipeline
using a synthetic trusted Constant profile. It demonstrates source
reconstruction only; it is not a native Factorio compatibility test.

## Mixed combinator and ordinary Entity example

This complete blueprint connects one Constant output to one ordinary Lamp
endpoint. The Lamp's packed-RGB configuration is emitted as a direct checked
Entity configuration; its circuit condition does not create a simulated Lamp
producer.

```json
{
  "blueprint": {
    "entities": [
      {
        "entity_number": 10,
        "name": "constant-combinator",
        "position": { "x": 0, "y": 0 },
        "control_behavior": {
          "is_on": true,
          "sections": { "sections": [] }
        }
      },
      {
        "entity_number": 20,
        "name": "small-lamp",
        "position": { "x": 2, "y": 1 },
        "direction": 4,
        "control_behavior": {
          "color_mode": 2,
          "use_colors": true,
          "rgb_signal": { "type": "virtual", "name": "signal-A" },
          "circuit_condition": {
            "first_signal": { "type": "virtual", "name": "signal-A" },
            "comparator": ">",
            "constant": 0
          }
        }
      }
    ],
    "wires": [[10, 1, 20, 1]]
  }
}
```

The verified source contains a `Constant(...)`, an `Entity("small-lamp", {...})`
configuration checked against the selected prototype schema, explicit `.at(...)`
placement, and one callable Lamp attachment to the imported Network. This
example demonstrates structural import only; it is not a claim about native
Lamp behavior.

### Generated source for the mixed example

This is the exact generated CombLang source for the mixed JSON above, not native
Factorio JSON:

<!-- prettier-ignore -->
```ts
const net1 = new Network<R>();
const e1 = Constant({}).at(0,0,0);
const e2 = Entity("small-lamp", {
  ["control_behavior"]: {
    ["color_mode"]: 2,
    ["use_colors"]: true,
    ["rgb_signal"]: {
      ["type"]: "virtual",
      ["name"]: "signal-A"
    },
    ["circuit_condition"]: {
      ["first_signal"]: {
        ["type"]: "virtual",
        ["name"]: "signal-A"
      },
      ["comparator"]: ">",
      ["constant"]: 0
    }
  }
}).at(2,1,4);
net1 += e1;
e2(net1);
e1.bind('circuit_red', e2.port('circuit_red'));
```

The example is structurally checked by the runtime's ordinary import pipeline
using synthetic trusted Constant and Lamp profiles. It demonstrates source
reconstruction only; it is not a native Factorio compatibility test.

## Mixed circuit and copper connection example

This document combines a Constant-to-Lamp circuit wire with a pole-switch-pole
copper path. The switch's left and right contacts stay distinct, and the copper
path does not add a source `Network`.

```json
{
  "blueprint": {
    "entities": [
      {
        "entity_number": 10,
        "name": "constant-combinator",
        "position": { "x": 0, "y": 0 },
        "control_behavior": {
          "is_on": true,
          "sections": { "sections": [] }
        }
      },
      {
        "entity_number": 20,
        "name": "small-lamp",
        "position": { "x": 2, "y": 1 },
        "direction": 4,
        "control_behavior": {
          "color_mode": 2,
          "use_colors": true,
          "rgb_signal": { "type": "virtual", "name": "signal-A" },
          "circuit_condition": {
            "first_signal": { "type": "virtual", "name": "signal-A" },
            "comparator": ">",
            "constant": 0
          }
        }
      },
      {
        "entity_number": 30,
        "name": "small-electric-pole",
        "position": { "x": 4, "y": 0 },
        "direction": 0
      },
      {
        "entity_number": 40,
        "name": "power-switch",
        "position": { "x": 6, "y": 0 },
        "direction": 0
      },
      {
        "entity_number": 50,
        "name": "small-electric-pole",
        "position": { "x": 8, "y": 0 },
        "direction": 0
      }
    ],
    "wires": [
      [10, 1, 20, 1],
      [30, 5, 40, 5],
      [40, 6, 50, 5]
    ]
  }
}
```

### Generated source for the circuit and copper example

The source reconstructs the logical circuit attachment and both physical copper
edges. The test suite checks that this exact source and the full edge set match
the JSON above.

<!-- prettier-ignore -->
```ts
const net1 = new Network<R>();
const e1 = Constant({}).at(0,0,0);
const e2 = Entity("small-lamp", {
  ["control_behavior"]: {
    ["color_mode"]: 2,
    ["use_colors"]: true,
    ["rgb_signal"]: {
      ["type"]: "virtual",
      ["name"]: "signal-A"
    },
    ["circuit_condition"]: {
      ["first_signal"]: {
        ["type"]: "virtual",
        ["name"]: "signal-A"
      },
      ["comparator"]: ">",
      ["constant"]: 0
    }
  }
}).at(2,1,4);
const e3 = Entity("small-electric-pole").at(4,0,0);
const e4 = Entity("power-switch").at(6,0,0);
const e5 = Entity("small-electric-pole").at(8,0,0);
net1 += e1;
e2(net1);
e1.bind('circuit_red', e2.port('circuit_red'));
e3.bind('pole_copper', e4.port('power_switch_left_copper'));
e4.bind('power_switch_right_copper', e5.port('pole_copper'));
```

## When a supported root is refused

A `blueprint` root is not enough: the current import subset must represent every
field that affects the reconstructed device. For example,
`$.blueprint.entities[0].control_behavior.select_highest_quality` is outside the
supported Selector Select/Count fields. Read the reported native path and the
family limits above, keep the original blueprint intact, and choose a source
representation only if it preserves the intended behavior. Do not make the
import pass by silently deleting an unknown or unsupported semantic field.

For exchange framing, lossless JSON rules, and codec error codes, see the
[blueprint exchange codec](blueprint-exchange-codec.md). For authoring the
constructors, see the linked [Constant](api/constant.md),
[Arithmetic](api/arithmetic.md), [Decider](api/decider.md), and
[Selector](api/selector.md) references.
