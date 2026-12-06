# Blueprint JSON export

[Documentation](README.md) · [Param API](api/parameters.md) · [Exchange codec](blueprint-exchange-codec.md)

Export a compiled circuit as readable Factorio blueprint JSON, either with
concrete values or with supported native numeric parameter metadata. JSON and
an importable exchange string are different outputs: use the separate
[exchange codec](blueprint-exchange-codec.md) to compress and encode JSON.

Passing compiler/simulator tests or producing JSON does not establish native
Factorio placement, parameter replacement or formula behavior.

## Source export CLI

The same local override array can select concrete values for
[`test --overrides`](testbench.md#concrete-cli-parameter-overrides). CLI tests
consume the matching bound plan and resolved circuit rather than re-executing
source or reading exported JSON. Their diagnostics/test report and exit codes
remain the test command's own contract; native `--parameters` export is separate.

```text
factorio-dsl parameters list [--json] [--project <comblang.json>] [--prototypes <database.json>] [--prototype-identity <id>] [source.factorio.ts]
factorio-dsl blueprint export [--json] [--modeled-wire-reach] [--modeled-circuit-relays] [--parameters | --overrides <values.json>] [--label <text>] [--output <document.json>] [--prototypes <database.json>] [--prototype-identity <id>] <source.factorio.ts>
factorio-dsl blueprint export [--json] [--modeled-wire-reach] [--modeled-circuit-relays] [--parameters | --overrides <values.json>] [--label <text>] [--output <document.json>] --project <comblang.json> [--prototype-identity <id>] [source.factorio.ts]
factorio-dsl blueprint export [--json] --exchange [--modeled-wire-reach] [--label <text>] --output <exchange.txt> --project <comblang.json> [--prototype-identity <id>] [source.factorio.ts]
```

Save this parameter-free source as `simple.factorio.ts`:

```ts
const A = Signal('virtual', 'signal-A');
const output = new Network();
output += CC(5 * A);
```

After building, run from the repository root:

```sh
node apps/cli/dist/main.js blueprint export simple.factorio.ts
node apps/cli/dist/main.js blueprint export --label "My circuit" --output simple.json simple.factorio.ts
node apps/cli/dist/main.js blueprint export --project examples/prototype-stack/comblang.json
```

`parameters list` describes declarations from one source execution. Save a
parameterized source as `numeric.factorio.ts` and list its detached descriptors
in declaration order:

```sh
node apps/cli/dist/main.js parameters list --json --prototypes database.json numeric.factorio.ts
node apps/cli/dist/main.js parameters list --project comblang.json
```

The JSON result is `{ "ok": true, "parameters": [...] }`, with compile
diagnostics when present. Plain output shows each ID, kind, JSON-quoted label and
JSON default; a source with no declarations prints `No parameters declared.`
Labels and defaults may repeat; IDs distinguish declarations only within this
execution. Plain-mode warnings go to stderr; JSON-mode warnings stay in the
diagnostic list. Compile errors return failure diagnostics and
no partial listing. As with export, exact combinators may need the selected
Entity-capable prototype environment.

Default export uses concrete defaults and emits no parameter metadata, even
when the source declares parameters. The label defaults to `CombLang generated
circuit`; Decider expansion retains the 1024-row limit. Explicit `--parameters`
requests supported numeric metadata and bounded Signal metadata from that same
owning compilation. Signal handles support Constant filter slots, Arithmetic
`first`/`second` input and `output` slots, and Selector slots, while matching
concrete fields in linked Deciders are also
replacement targets; export never falls back to concrete output after rejection. Without declarations, both modes
produce an ordinary document without empty parameter rows. Concrete
`--overrides` mode accepts only an empty array when there are no declarations.

`--project` uses the configured source and prototype database. A legacy
manifest without `files` compiles its single source; an optional positional
source selects a replacement. A manifest with `files` opts into linked-module
mode and compiles the configured circuit entry and its imports; positional
entry overrides are rejected. Both `parameters list` and export use that same
linked compilation. They do not run tests or gate on test-graph diagnostics, so
test-only errors do not prevent inspecting or exporting a valid circuit. The
`--project`
filename resolves from the current working directory; paths configured inside
that file resolve from its directory. Override and output paths resolve from
the current working directory. Prototype identity selection follows the same
rules as `check` and `test`; an explicit `--prototype-identity` may repeat a
project pin or pin an unpinned project. Malformed export arguments are rejected
before project or provider loading.

Project manifests may include verified native Decider data assets. An asset
Decider with more than 1,024 ordered condition rows can be exported through the
host-only bounded path:

```sh
node apps/cli/dist/main.js blueprint export --project comblang.json --output circuit.json
```

Use `--exchange` to write a project export in Factorio's exchange format:

```sh
node apps/cli/dist/main.js blueprint export --exchange --project comblang.json --output circuit.exchange.txt
```

The format is selected only by `--exchange`; the output filename suffix does not
change it. This option requires `--project` and `--output`. Ordinary project
exports use the standard exchange codec limits. A Decider asset above 1,024
condition rows uses the host-only bounded path and requires a concrete circuit;
that large-asset path does not support `--parameters`, `--overrides` or
`--modeled-circuit-relays`.

The project path verifies the manifest asset digest and source-call identity,
then emits bounded native blueprint JSON. By default that JSON is written
directly to the required output file; with `--exchange`, the JSON text is encoded
to Factorio exchange format before the exclusive file is created. It allows at
most 200,000 condition rows per authenticated asset Decider and
applies aggregate limits of 5,000,000 JSON nodes, 64 MiB of strings and 64 MiB
of emitted JSON. Other Deciders keep the 1,024-row limit; ordinary compiler and
web exports keep their existing limits. Exchange encoding streams UTF-8 text
from the bounded emitter without building a lossless JSON tree. It permits up to
64 MiB of uncompressed JSON while retaining the codec defaults of 6 MiB for
compressed data and 8 MiB for the final exchange string. A JSON success report
contains the output path and size/count summary rather than embedding the
artifact; exchange reports also include `format: "exchange"` and
`documentBytes`. The Tetris 0.9.1 JSON export is 23,760,520 bytes, below the
default 25,165,824-byte document limit, but ordinary `blueprint encode` still
stops at `BPD1004` when aggregate JSON strings exceed 4,194,304 bytes (observed
at `$.blueprint.entities[1].control_behavior.decider_conditions.conditions[40838].first_signal.name`).

Save this numeric example as `numeric.factorio.ts`:

```ts
const A = Signal('virtual', 'signal-A');
const amount = Param.number('Amount', 5, { variable: 'x' });
const limit = Param.number('Limit', 111, { formula: 'x * 2', dependent: true });
const output = new Network();
output += Constant({
  sections: [
    {
      filters: [
        { signal: A, value: amount },
        { signal: Signal('virtual', 'signal-B'), value: limit },
      ],
    },
  ],
});
```

Exact combinators require a matching Entity-capable prototype environment.
There is no implicit provider or synthetic profile in the CLI. Replace
`database.json` below with your normalized database containing the selected
combinator prototypes and the capabilities required by existing provisioning:

```sh
node apps/cli/dist/main.js blueprint export --prototypes database.json --parameters --output numeric.json numeric.factorio.ts
node apps/cli/dist/main.js blueprint encode --output numeric.txt numeric.json
```

For concrete local overrides, write a JSON array using the listed declaration
IDs and the runtime adapter's `{ id, value }` shape. For example, if the source
declares two numeric parameters in that order:

```json
[
  { "id": 0, "value": 11 },
  { "id": 1, "value": 42 }
]
```

Then export the bound concrete circuit (this mode cannot be combined with
`--parameters`):

```sh
node apps/cli/dist/main.js blueprint export --prototypes database.json --overrides values.json --output chosen.json numeric.factorio.ts
```

Overrides are a full snapshot against the source's original defaults, not a
delta: omitted IDs reset to their declared defaults. Keep explicit entries even
when their value equals the default; in particular, an explicit override for an
unused declaration must retain the runtime adapter's `CP1001` error. IDs are
local to this listing/source execution, follow declaration order and are not
stable across source edits or dynamic executions. A separate list and export
command execute source separately, so a dynamic source is not implicitly pinned
to the earlier listing.

The override file is ordinary JSON and is read as bounded UTF-8 input (1 MiB
maximum) before project/provider loading or source execution. Its array, ID,
Signal and slot semantics are validated by the existing runtime binding adapter;
there is no second CLI validator, label-keyed format or `id=value` syntax. For a
source without declarations only `[]` is accepted; any other override input is
an explicit error, never ignored. Binding failures keep their `CP1000`/`CP1001`
codes, semantic paths and declaration spans, and do not create an output file or
fall back to defaults.

Concrete overrides use the [Param API's supported source slots](api/parameters.md#supported-fields).
An unsupported use is an explicit error, not a fallback to the declared default.
The CLI does not add source syntax or evaluate user-authored formula metadata.

The optional `--prototype-identity <id>` pins the provider identity, with the
same validation as `check`/`test`. Source executes once per invocation. Ordinary
export and native-template mode use original defaults; concrete `--overrides`
export uses the chosen bound values. Neither mode evaluates opaque formula
metadata. Numeric `variable`, `formula` and `dependent` fields are preserved
opaquely. Separately, the opt-in native-template exporter can render registered
numeric expressions used directly in Constant filter counts, exact Arithmetic
constant operands, constant-right Decider thresholds and output counts, and
Selector `select` indices as bounded derived formula rows. Authenticated recipe
ingredient amounts and expressions containing them are supported in those
Decider slots. Number dependencies require an owned declaration with an
explicit valid variable and direct-leaf metadata; amount leaves render through
their owning Signal parameter and actual ingredient index. The final expression
original is retained when local amount resolution is unavailable;
its original row is retained even when the original value has no direct physical
use. Truly unreferenced declarations still reject. A user-returned Constant-only `(x * 2)`
placement records A=9 and B=18 at Amount=9; see the
[bounded native observation](api/parameters.md#bounded-typed-native-numeric-formulas).
Registered `/` and `**` expressions use finite JavaScript-number arithmetic
locally; zero denominators, non-finite power results and fractional final integer
slots fail with `CP1000`. Native projection retains the expression tree and maps
`**` to native `^`; general formula evaluation and placement remain unverified.
A separate [native parameter matrix capture](api/parameters.md#native-parameter-matrix-capture)
records direct/composed recipe-amount values in specific placed Constant,
Arithmetic, Decider and Selector fields. It does not cover general formula
syntax or combinator ticking. The same local DAG recognizes calls to the original
`Math.abs`, `Math.log2`, `Math.sign`, `Math.min` and `Math.max` references when a
call directly receives an owning number parameter or source expression. Symbolic
calls require one argument for `abs`/`log2`/`sign` and 2–255 for `min`/`max`;
parameter-free calls remain ordinary JavaScript. Native export can retain these
nodes as bounded function-formula text in its existing eligible slots, but that
text is not Factorio parsing or placement evidence. TypeScript `^` remains
bitwise XOR. Outside the exact recipe-amount and stack-size fields in the two
captures, Arithmetic, Decider and Selector formula placement and general formula
validity remain unverified. The [stack-size/quality placement](../packages/compiler/src/fixtures/native-stack-quality-placed.blueprint.json)
records direct `pN_s` value 50 in Constant, Arithmetic and Decider fields and
composed value 203 in Constant, Decider else-count and Selector-index fields.
Its nine non-Constant quality
occurrences cover Arithmetic, Decider and Selector fields; it does not establish
arbitrary formula syntax, quality substitution or circuit ticking. Signal
parameters are supported for concrete item, fluid,
or virtual defaults, including non-normal qualities accepted by the selected
provider when it exposes quality capability, in direct Constant
filter `signal`, exact Arithmetic `first`, `second` and `output`, Selector select-index Signal or
Selector count-output slots, subject to the bounded placeholder and linked
Constant/Arithmetic/Selector/Decider producer rules in the Param reference. Matching
concrete Signals in eligible Constant, Arithmetic, Selector and Decider fields are
also replaced. Decider condition inputs and copied or weighted constant outputs
in either branch accept Signal parameters, including fixed-quality views.
A `select.index` Signal supplies the numeric index from the input
network; a `count.output` Signal names the result that receives the count.
Other Signal slots or unsupported default forms,
expressions, unused parameters, ambiguous equal originals and non-int32 declared
numeric originals fail explicitly in `--parameters` native-metadata mode. Formula
operands may be any finite numeric literal, but each raw evaluated formula
default must still fit signed int32; local integer destinations continue to
reject fractional results. See
the [supported source slots](api/parameters.md#supported-fields) and
[native-metadata export limits](api/parameters.md#formula-metadata-and-export-modes).

Without `--output`, plain stdout contains only native JSON; warnings go to stderr.
With `--json`, stdout contains `{ "ok": true, "document": ... }`, with
`diagnostics` only when nonempty. File output contains only the native document;
stdout reports `Wrote <absolute path>` or `{ "ok": true, "output": ... }`.
Existing files, including the source itself, are never overwritten. The bounded
UTF-8 reader and output byte guard reuse the codec defaults. JSON is prepared
before exclusive file creation; a later I/O error can leave a partial file.

Failures exit with code 2, without publishing a document. Plain errors retain
source locations on stderr; `--json` uses
`{ "ok": false, "error": { "code": ..., "message": ..., "path": ..., "span": ..., "related": ... } }`
with optional error fields and a nonempty diagnostic list for compile errors.
Compiler/export codes such as `CP1002` are retained. Arguments are validated
before source execution. Exactly one source is accepted without `--project`; a
legacy project accepts zero or one explicit source, while a linked manifest
does not accept a positional entry override. `--` ends option parsing for
literal filenames beginning with `-`. Direct source invocations still compile
one file; linked modules require a project manifest with `files`. `--format` is
unsupported. `--exchange` requires `--project` and `--output`; ordinary source
exports remain native JSON unless that flag is selected. The web panel also offers
both [concrete parameter controls](#optional-worker-local-parameter-binding)
and the separate [numeric native-metadata export mode](#web-blueprint-panel).

## Mapping

- arithmetic, decider, constant, and selector producers map to their native
  combinator prototypes;
- resolved Signal IDs retain their type and optional quality, while default
  item type is omitted from exported Signal IDs;
- resolved red/green Networks choose physical connector IDs and deterministic
  wire chains;
- arithmetic and Decider operands retain explicit red/green input selection;
- `pair(red, green)` connects both colors without allocating another device;
- explicit `.at(x, y, direction?)` placement is preserved and remaining
  entities receive deterministic positions;
- one linked producer plus one Entity emits one physical blueprint Entity.
  Placement and native configuration come from the Entity, while topology and
  output behavior come from the producer.
- Constant sections retain their one-based `index`, `active` state, ordered
  filters, `multiplier`, and optional `group`; unqualified filters export
  `quality: "normal"` explicitly. These fields are structurally preserved in
  the preview and do not claim native Factorio multiplier/group semantics.

Raw Entity configuration is copied after bounded JSON validation, with
compiler-owned identity, placement, direction, and wire fields kept separate.
Typed configuration is lowered only when its profile-owned rule and evidence
are valid. Opaque typed/payload values are rejected; they cannot silently
become native preview data.

The exact computation surface currently emits Constant sections, the supported
Arithmetic operations, ordered Decider branches, and Selector `select` or
`count`. Selector operations `random`, `quality-filter`, `quality-transfer`,
`rocket-capacity`, `stack-size`, and `time` remain explicit unsupported
diagnostics. These
outputs are deterministic implementation/model previews, not native Factorio
conformance or import/export round-trip evidence.

### Modeled circuit-wire reach

Reach diagnostics use the selected trusted prototype profile's finite,
nonnegative `circuit_wire_max_distance` facts for supported normal-quality
standard combinators. For normal-quality Constant and Arithmetic contacts with
cardinal directions, the shipped Space Age 2.1.24 database enables the
oriented-footprint estimate only when the canonical provider context matches
the bundled database identity. Other supported profiles keep the center-distance
estimate; missing or unsupported facts remain unknown. A raw Entity that names
a non-normal or unresolved quality does not receive the footprint estimate;
such quality remains unknown under the reach assessment.

For covered contacts, rotate the provider dimensions from their north-facing
orientation, then compute the Euclidean gap between the two footprints:
`gapX = max(0, abs(dx) - (widthA + widthB) / 2)` and
`gapY = max(0, abs(dy) - (heightA + heightB) / 2)`. The estimate accepts when
`sqrt(gapX² + gapY²) <= min(limitA, limitB)`, including the boundary. In the
bundled profile Arithmetic is 1x2 north/south and 2x1 east/west. This estimate
was compared retrospectively with 78 recorded 2.1.24 connection attempts: 64
normal-quality trials and 14 rare Constant controls. Across all 78 outcomes, the
oriented-footprint gap matched 78/78; center distance matched 64/78, axis-wise
gap 74/78, and directional support 76/78. This aggregate fit includes the rare
controls, but runtime footprint assessment remains limited to normal-quality
Constant/Arithmetic contacts. The sample includes diagonal rejection and the
mixed east-facing boundary; it does not establish a universal Factorio
connection formula.

The center-distance estimate compares placed Entity centers by Euclidean
distance against the smaller endpoint limit. Both estimates are diagnostic
models, not a general native guarantee. Runtime use does not extend the
footprint model to Decider, Selector, non-normal qualities, modded profiles or
non-cardinal directions, and it says nothing about copper reach. The rare
Constant controls contribute to retrospective fit only; they do not authorize
non-normal-quality assessment.

The shipped Space Age 2.1.24 profile includes normalized raw
`circuit_wire_max_distance` facts; each of the four standard combinators has a
recorded reach of 9. The current raw dump matches the manifest input hash. The
Factorio/mod version metadata was owner-confirmed separately because the raw
dump itself does not authenticate its provenance. The exact bundled database
identity scopes footprint reach to its covered Constant/Arithmetic profiles;
custom profiles can provide reach facts for the center-distance estimate.
Missing facts remain unknown. In the browser, a Network with no usable reach
facts is marked unverified once rather than being reported as measured success.

Reach findings are shown separately from native JSON: the CLI writes reach
advisories to stderr, while the browser displays them beside the copyable
document. By default, they do not alter JSON fields, explicit binds, or the
deterministic automatic wire tree. An overlong selected automatic edge stays
in the output even when an alternate in-range tree exists.

CLI users can opt into automatic selection from the modeled tree with
`--modeled-wire-reach`, for example:

```sh
factorio-dsl blueprint export --modeled-wire-reach --prototypes ./trusted-prototypes.json circuit.factorio.ts
```

Before selecting wires, the option tries nearby free positions for automatic
devices. It accepts a move when it removes at least one selected edge beyond
modeled reach without introducing another in any affected Network. Explicit
positions and both endpoints of every copper wire keep their positions. The
search is bounded and can leave some overreach advisories in place.

The option uses the alternate tree only when every required edge is reachable
under the selected profile facts and the applicable reach estimate. Covered
bundled Constant/Arithmetic contacts use the oriented-footprint estimate;
other supported contacts use center distance. If facts are missing, the model
requires an unknown edge, a mandatory bind exceeds its
modeled limit, or the model is disconnected, export keeps the existing wire
completion and reports the fallback. Explicit binds, including their source
provenance, remain intact. The selected profile must supply appropriate
`circuit_wire_max_distance` facts; this approximation does not validate native
Factorio connections beyond the recorded covered sample. Each advisory names
the estimate it used. The browser and ordinary CLI export keep the existing
default policy.

CLI users can explicitly request bounded straight Constant-combinator relay
insertion with `--modeled-circuit-relays`:

```sh
factorio-dsl blueprint export --modeled-circuit-relays --prototypes ./trusted-prototypes.json circuit.factorio.ts
```

This option first selects a fully modeled tree using existing contacts. It then
tries relay insertion on selected automatic overlong edges when no fully
reachable tree exists. It uses only the Constant-combinator profile selected by
the compilation's trusted provider, which must include finite positive circuit
wire reach and positive integer tile dimensions. If either fact is unavailable,
the command preserves the existing export and reports the reason on stderr.
The command also reports the number of inserted relays on stderr. Explicit
binds and copper wires remain intact, and `--modeled-wire-reach` alone never
inserts relays. Relay planning uses the same applicable estimate policy as tree
selection, and reach diagnostics name the model used. Native verification
remains limited to the recorded 2.1.24 sample; other profiles and contact
classes are not validated by it.

### Modeled pinned-footprint reservations and overlap

Pinned standard combinators retain their existing name-based dimensions:
Constant is 1x1; Arithmetic, Decider and Selector are 2x1 at cardinal
directions 4/12 and 1x2 at 0/8. For a pinned ordinary Entity, the selected
trusted provider's complete `tileWidth` and `tileHeight` are used when
available. These values are tile reservation estimates: the prototype
normalizer prefers explicit dimensions and can fill a missing axis from the
corresponding collision-box bounds. If either dimension is unavailable, generic
Entities keep the previous single-tile reservation. Existing profile-free
standard combinators continue to use their name-based defaults.

Automatic combinators avoid reserved pinned footprints without moving explicit
coordinates. Cardinal rotations swap rectangular dimensions. Large reservations
are represented as bounded rectangles rather than a tile allocation
proportional to their area; this is a deterministic layout policy, not a claim
that the provider's dimensions exactly match native collision geometry.

Overlap diagnostics use centered continuous AABBs for explicitly placed
entities whose standard or selected-profile dimensions are known. An omitted
direction uses the existing default direction 4. Positive-area intersection
emits `BPPLACE001`, while rectangles that only touch at an edge or corner are
accepted. Unknown profiles and unsupported rotations remain unassessed. This
diagnostic geometry is separate from the tile-grid reservation heuristic used
for automatic placement.

The CLI writes overlap notes to stderr, and the browser shows them beside the
copyable document for default, bound and template exports. Findings identify
both emitted entity numbers and use the placement source spans when available.
They do not move explicit entities, change numbering or wires, or enter native
JSON. The model reports geometric overlap only; Factorio collision behavior
has not been verified in game.

Nested Decider conditions are expanded into OR-connected groups of AND
comparisons with a default 1024-row export allocation limit. A missing resolved
operand color, unsupported native field, malformed physical Entity, or excessive
condition expansion fails with a source-aware `BlueprintJsonError`; the
generator never truncates or changes the circuit silently.

## Optional Worker result export

Embedding hosts can request export data with a parse result. Message fields,
error handling and cloneable transport are documented in the
[Worker reference](compiler-worker-parameters.md#result-export). These options
are not part of a circuit source file.

## Optional Worker-local parameter binding

For the embedding protocol and retained-capture ownership, see
[Worker parameter binding](compiler-worker-parameters.md#parameter-binding).
The following instructions describe the workbench controls.

The workbench opts into parameter capture on compilation. Its **Circuit
parameters** section lists number and Signal declarations. **Apply** binds the
edited values against that retained source; **Reset** restores the original
declaration defaults and binds an empty override snapshot. Neither action reruns
source. Each successful binding supplies the matching concrete plan and resolved
circuit to preview, independent circuit tests, and concrete blueprint JSON.

Numeric inputs accept fractional values without integer clamping; invalid values
are reported by the Worker at their declaration. Signal fields select a namespace
and accept exact name and optional quality text. Empty quality means omitted/normal;
omitted, empty and `normal` quality compare equally when deciding whether a default
has changed. Signal names and other quality text are not trimmed. Unchanged
declarations are omitted from each full snapshot, including unused declarations.
Errors clear the previous preview, tests and copy payload while retaining edited
fields for a valid retry. Original generated JavaScript remains the source output.

Each successful bind creates a fresh simulation at T0; previous tick edits and
history are not carried over. New Apply/Reset requests can replace a queued bind
with the latest values. Source or prototype-profile changes immediately invalidate
the controls. Worker loss or an expired capture disables Apply/Reset; **Recompile
source** explicitly executes the current source again to obtain a new capture.
Sources without declarations show an empty-parameters message. Parameter drafts
and capture tokens are not saved across reloads or source recompilation. This
browser-local binding behavior does not establish native Factorio acceptance.

### Web blueprint panel

The labelled **Include parameters** checkbox is off by default and is
not saved across reloads. Turning it on recompiles the current source through
the existing Worker and displays its exact native export document. **Copy
blueprint** encodes the displayed document as a Factorio exchange string for
direct import; the panel itself continues to show readable JSON, not an
export-result envelope. With no declarations, the copied string encodes the
ordinary concrete document. Turning the checkbox off restores concrete artifact
export.

Only the supported native numeric slots and bounded Constant/Arithmetic/Selector
Signal parameter slots described in the Param API are captured. Matching
concrete Decider condition and then/else Signal fields are replacement targets,
not new nominal parameter slots. Unsupported Signal parameters or other export failures show located diagnostics in the
blueprint panel and disable copy; a missing Worker export result is also an
explicit unavailable error, never a concrete fallback. Successful compilation
still permits concrete simulation and circuit tests. Pending recompilation,
source/profile errors and mode changes immediately clear the previous copy
payload. Changing the checkbox does not edit source or test drafts; recompilation
uses the existing fresh-simulation behavior rather than migrating tick state.

While **Include parameters** is checked, Apply/Reset are disabled: this
mode exports the original source template, rather than a bound circuit. Turning it
on recompiles source and resets local parameter edits to the declaration defaults.
Turn it off to edit and bind concrete values again. Native formula strings are
preserved as metadata and are not evaluated locally; template-mode simulation uses
the declared defaults.
Showing or copying a document is not evidence of native placement or formula
validity.

On a phone, open **Files** from the bottom navigation and use **Export** in the
drawer header. The header stays visible while browsing a long file list. The export
panel opens in the visible area and can be closed there; open **Files** and tap
**Export** again to reopen it.

## Export limits and evidence

Exact configurations require the selected prototype provider; a schema-known
Entity is not automatically callable or simulated. Unsupported export fields,
missing colors and excessive Decider expansion fail explicitly rather than
being truncated. Raw Entity JSON remains bounded, and cannot override
compiler-owned placement, identity or wire fields.

For compiler validation budgets and the generated lookup acceptance example,
see [projection evidence](compiler-worker-parameters.md#generated-lookup-evidence).
Those are implementation/model limits, not Factorio device-capacity claims.

The [native editor retention template](../packages/compiler/src/fixtures/native-formula-retention-template.blueprint.json),
[placed blueprint](../packages/compiler/src/fixtures/native-formula-retention-placed.blueprint.json)
and [provenance](../packages/compiler/src/fixtures/native-formula-retention.provenance.json)
record the bounded Factorio 2.1.24 formula-only/transitive parameter capture,
including one placed Constant with six stored virtual-signal values and an
omitted `wires` property. The document/exchange codec preserves the top-level
native parameter metadata losslessly. Source import reconstructs supported
placed physical configuration and does not synthesize source `Param`
declarations from those native metadata rows. See the [parameter capture and
limits](api/parameters.md#native-editor-formula-retention-capture); it does not
claim general native formula evaluation or local evaluation of opaque strings.

Embedding applications may call `generateBlueprintJson(ir, { label })` from
`@comblang/compiler`; that takes an existing concrete circuit IR. It is not a DSL
operation and does not create a retained parameter session or perform native
parameter substitution.
