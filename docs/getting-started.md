# Getting started

[Documentation](README.md) · [Circuit basics](circuit-basics.md) · [Language reference](language-reference.md)

CombLang builds Factorio circuit hardware from TypeScript-shaped source. The
workbench compiles locally in your browser, lets you test signal values over
ticks, and produces blueprint JSON. No backend or project-owned Factorio mod
is required.

## Run the workbench

For a local checkout, install Node.js 22+ and npm 11+, then run from the
repository root:

```sh
npm install
npm run dev:web
```

Installation needs network access unless dependencies are already available;
you do not need to reinstall them on every run. Open the URL printed by Vite
(normally `http://localhost:5173/`). The development server listens on `0.0.0.0`
and uses a fixed port, so another device on your local network can use your
computer's LAN address with port 5173. Do not start another server when that
port is already in use.

## Work with project files

Use **Files** → **New file** to create a TypeScript file, then open it from the
file list or an editor tab. **Set as circuit** selects the file to compile.
**Set as tests** selects the test entry. Both can import shared helpers using
relative paths with the `.ts` extension. Selecting a file tab keeps the
entrypoints in place. Rename updates supported relative named imports, including
imports inside the moved file; the workbench lists imports it cannot safely
rewrite before you confirm. Removing a file with known dependents asks for
confirmation. Removing the test entry clears that role, and the circuit entry
must be reassigned before it can be removed.

To follow a named import or its use, put the caret on the name and choose **Go
to definition** or press **F12**. The workbench opens the declaring project file,
including when the import uses an alias.

Hover over an arithmetic operator in CodeMirror, or put the caret on it and
choose **Explain operator**. When the source establishes the operator's role,
the explanation distinguishes numeric computation, a signal count, and
circuit arithmetic. Some operators depend on values known only during execution.

CodeMirror suggestions use the current prefix. In a named import, they can
complete a relative project path or an exported name. Accepting a suggestion
inserts the identifier or path fragment.

The workbench saves file contents and entrypoint choices in the browser. The
first load migrates existing source and test drafts into the project while
retaining the original drafts for recovery. **Export project** downloads a
versioned `comblang.workbench-project/v1` JSON document containing the exact
source files, canonical project paths, circuit/test entrypoints, and active-file
preference. Import validates the complete document and previews its files and
roles before **Apply project** replaces the open project. **Cancel** leaves the
open project untouched. Project JSON is limited to 64 MiB; source snapshots
remain limited to 256 files and 8 MiB of source text. If browser storage is
unavailable or saving fails, the imported project remains editable in the page
and the previous saved project is left intact. Compiler state, prototype
profiles, test results, and parameter-binding tokens are not part of the
document. Project transfer is separate from **Import blueprint** and **Export
blueprint**. See [supported local module syntax](compile-time-javascript.md).

## Compile your first circuit

Replace the Source editor contents with this complete program:

```ts
const A = Signal('virtual', 'signal-A');
const input = CC(5 * A);
const output = new Network();
output[A] += input[A] * 2 + 1;
```

You should get three combinators: one Constant and two arithmetic stages. Source
changes trigger compilation automatically. Diagnostics link back to the source,
and the blueprint panel shows the exported document. **Copy blueprint** copies the
current readable JSON, not a compressed Factorio exchange string.

On a cold load, the compiler Worker may need time to download its module before
the first compilation can run. CombLang keeps that request pending while the same
Worker finishes loading; a slow connection can make the first compile take longer.

To include supported numeric and Signal parameter metadata, open **Files** →
**Export blueprint** and enable **Include parameters**. It defaults off and is not
saved across reloads; changing it recompiles the source and includes supported metadata in the
displayed/copied JSON. Unsupported slots or other export errors disable copy and
appear in that panel; successful compilation still allows simulation and tests.
Simulation uses concrete defaults, not native formula strings. This checkbox
does not edit drafts or offer parameter overrides, and a mode-triggered compile
starts a fresh simulation. See [blueprint export](blueprint-json.md#web-blueprint-panel)
and the [parameter export reference](api/parameters.md#formula-metadata-and-export-modes)
for the bounded slots and native-evidence limits.

In the simulation controls, advance three ticks: A on `output` should be 11.
All Networks start empty at T0. The Constant emits 5 at T1, multiplication
emits 10 at T2 and addition emits 11 at T3. Source execution builds the circuit;
it does not run a simulation tick for each source statement.

To turn a supported existing blueprint into editable CombLang source, open
**Files** → **Import blueprint** or use the CLI import command.
Both require the exact trusted prototype profiles and refuse fields outside the
reviewed Constant, Arithmetic, Decider and Selector subset. See
[Blueprint-to-source import](blueprint-source-import.md) for the supported
shapes, the separate preview/replacement step, and a verified example.

## Run a first test

Keep that circuit in Source and put the following in the test editor:

```js
test('scales A after three ticks', ({ network, tick, expectSignal }) => {
  const A = Signal('virtual', 'signal-A');
  const output = network('output');
  expectSignal(output, A).toBe(0);
  tick(3);
  expectSignal(output, A).toBe(11);
});
```

Run the test with the workbench's test controls. Each test gets a fresh
circuit/session. The test file is ordinary synchronous JavaScript, not the
operator-transformed circuit DSL. Use the test API to read/write signals;
do not paste circuit expressions such as `5 * A` into test drives.
For saved values, select a case and open **Test** in the lower debugging workspace
(**Values** in the mobile panel navigation).
Choose a recorded **Network**, then select a `Tn` button in its trace table.
The inspector reads that case's saved trace without rerunning the test. An empty
known bus means zero signals; **Unknown** shows its recorded origins. Live values
remain in the separate **Live** tab, and Signal/object traces keep their own view.
Missing traces or ticks outside the recorded range are unavailable, never zero.
Continue with the [testbench reference](testbench.md#executable-files) for
external inputs, assertions, traces and failures.

## Save, reload and use a phone

Source and test drafts are independent per browser tab and survive reloads.
Closing the tab ends its draft session; keep important code in files as well.
On desktop, drag the dividers beside **Files** and **Properties**, or above
**Debug**, to resize those panels. Keyboard users can focus a divider and use
the arrow keys. On phones, the document tabs have their own horizontally
scrollable row beneath the environment header.
CodeMirror is the default editor on desktop and mobile, with line wrapping off
by default. The Source header can switch to a native textarea when that works
better with a particular device's keyboard or IME.

DSL completions insert names only, without constructor templates or example
arguments. On Android, CodeMirror uses a compatibility input path and opens
completions only on an explicit request (for example, Ctrl+Space with a keyboard).
These measures address known input failure paths; they do not establish that all
phone/browser/keyboard combinations are reliable. Use **Native editor** if moving
the cursor still duplicates or replaces text.

For an optional local trace, open **More → Advanced settings → Editor input
diagnostics**, then start capture, focus a word and tap elsewhere a few times.
Stop capture and choose **Copy trace** if the issue reproduces; the JSON identifies source/test editor modes, compatibility policy,
user agent, selection offsets and change lengths, but excludes source and
clipboard text. The trace is kept in this page until you explicitly copy it.
Compare **Native editor** if useful. This host-side trace helps describe an event
sequence; it does not verify behavior on a particular phone.

A production web build caches the application for offline use after a
successful initial load. Development mode does not install that production
cache; an already open development page can recompile offline while its
compiler Worker remains alive. A page not loaded/cached before going offline
cannot fetch missing assets. A later deployment can use static hosting such
as GitHub Pages; no server-side compiler is needed.

## Check a circuit without the browser

Save the circuit as `main.factorio.ts` and the test as `circuit.test.js`:

```sh
npm run cli -- check main.factorio.ts
npm run cli -- test main.factorio.ts circuit.test.js
```

Add `--json` for machine-readable results. The browser is not required for
compiler or simulator validation. Direct source arguments compile one
synchronous file. For local imports and shared helpers, opt into linked-module
mode by declaring the additional source paths in the project manifest's `files`
array; see [project-backed export and parameter listing](blueprint-json.md#source-export-cli).

## List and bind CLI parameters

For a parameterized source, `npm run cli -- parameters list --json <source>`
shows declaration IDs, kinds, labels and defaults. With `--project`, the
configured source is used unless you give one explicit source. IDs belong only
to that source execution, so use them with the same source and do not persist
them across edits or dynamic executions.

`blueprint export --overrides <values.json>` produces a concrete export using
the existing local binding support. The JSON file is a full `{id, value}`
snapshot; omitted IDs return to their original defaults. For example:

```json
[{ "id": 0, "value": 11 }]
```

```sh
npm run cli -- parameters list --json --project comblang.json
npm run cli -- blueprint export --project comblang.json --overrides values.json --output chosen.json
npm run cli -- test --project comblang.json --overrides values.json
```

The override file and output path are relative to the current working directory;
project-configured source, test and prototype paths are relative to the project file.
For `test`, give both explicit source and test paths or neither; explicit paths
resolve from the current working directory. Circuit source runs once, and every
test starts independently at T0 with the selected concrete values. Binding errors
are setup failures, not passed or skipped tests. See [CLI test overrides](testbench.md#concrete-cli-parameter-overrides)
for reports, exit codes and limits.
Concrete overrides cannot be combined with `--parameters`, which requests the
separate native numeric-metadata export mode. See [blueprint export](blueprint-json.md#source-export-cli)
for supported slots, ID lifetime, errors and evidence limits.

## Prototypes and entities

The browser offers bundled Base + Space Age prototype data. Ordinary circuit
examples above do not require a custom database. For other modpacks you may
provide the output of Factorio's `--dump-data` together with matching environment
metadata. Read [Prototype environment](prototype-environment.md) for exact
import/normalization steps, CLI selection and metadata requirements.

Configuring an Entity does not automatically make it callable or simulated.
Read the [Entity API](language-reference.md#provider--and-host-bound-entities)
for capability limits. Passing simulator tests or producing JSON is not proof
that every native Factorio behavior has been verified.

## Next steps

- Learn the circuit-building model in [Circuit basics](circuit-basics.md).
- Look up exact syntax in [Language reference](language-reference.md).
- Browse [complete examples](../examples) or the [documentation index](README.md).
- For repository development, `npm run check` validates formatting, types,
  catalogs, prototype integrity and tests; `npm run build` builds CLI and static
  web assets. Neither command is required after every editor change.
