# Physical schematic and source-linked inspection

The read-only Schematic view renders the exact entity positions, directions, and
wire tuples from the same native blueprint projection used by Blueprint JSON. A
detached sidecar keeps emitted `entity_number` values associated with their
physical Entity and Producer owners, and records resolved Network identities at
native contacts. The sidecar is not included in exported blueprint JSON. Creating
or navigating the view does not replay source or export another blueprint.

## Read the physical schematic

Open **Schematic** beside the source and test-code tabs. Blueprint export is in
the lower workspace beside test output and blueprint import. One scene unit is
one Factorio tile; fractional and negative blueprint coordinates are preserved.
Constant combinators use a known 1×1 footprint. Arithmetic and decider
combinators and selector combinators use a 1×2 footprint, rotated for the
exported cardinal orientation.
Other prototypes currently use a visibly approximate 1×1 body until a known
footprint is supplied. Display contact anchors are approximate: blueprint wire
tuples identify entity and connector numbers, not exact socket coordinates.
For non-cardinal directions of known rectangular combinators, the body is an
approximate axis-aligned footprint extent; the exact exported direction remains
available in selection details.
Combinator bodies show short typed operation summaries at readable zoom; they do
not print raw JSON on the drawing. Labels and summaries clip to the device body,
and a direction marker shows its exported orientation. These labels do not change
body dimensions. Very large scenes use a sparse coarse overview; Fit includes the
full scene bounds, and the view observes hidden-to-visible and viewport resizing.

Use **Fit**, the zoom controls, the mouse wheel, or drag to move continuously
through the exported scene. Arrow keys pan the focused viewport; plus and minus
zoom. The view uses a spatial lookup to materialize only visible bodies, with a
limit of 1,800 bodies and 4,000 wires per viewport render. Search by device or
Network identity, label, producer kind, color, alias, or recorded origin. Search
reveals the physical owner; if one source owner maps to several native entities,
all of those instances are highlighted together. Selecting a device or Network
keeps exact identity and source navigation in the compact Properties sidebar.

The diagram draws only wire tuples present in the accepted export. Automatic
Network MST edges, mandatory circuit edges, and copper edges retain their exact
edge index, endpoint entity numbers, connector roles, and recorded colors. Their
orthogonal routes are presentation paths around nearby body rectangles; bends do
not create electrical junctions or modify native wires. The router uses local
indexed obstacles, considers at most 24 nearby bodies, 14,000 segment checks,
4,096 spatial cells, and 5,000 search expansions per route. A route beyond those
budgets is marked unresolved instead of being drawn through unchecked bodies.
Long edges whose endpoint bounding box crosses the viewport remain eligible for
rendering even if both endpoint bodies are outside it. A crossing is not a
junction. None of this establishes Factorio reach, exact sprites, or exact socket
placement.

The lower **Debug workspace** has explicit **Live** and **Test** inspection contexts,
plus **Test output**, **Blueprint import**, and **Blueprint export** tabs. Opening
an output leaves the current code or schematic document in place. Live simulation
controls, the selected Network's current signals,
timeline, and collapsed state editor share the document and Properties width.
On wide screens, the simulation controls and the Network, Values, and History
choices share one aligned row. On narrow screens, controls wrap and the timeline
table scrolls independently without widening the page.
Recorded test traces remain read-only and retain their run, case, target, and tick
identity. Selecting a recorded row still chooses its captured tick. On mobile,
Values opens a full scrollable panel rather than a narrow desktop strip. Existing
source/profile/build freshness guards remain in force; selecting or searching a
diagram object does not compile source. Browser, touch, and native Factorio visual
acceptance are separate and have not been established by unit tests.

On desktop, **Files**, **Properties**, and **Debug** beside the document tabs toggle
the surrounding panels. Drag the separators beside Files and Properties, or the
separator above Debug, to resize those panels; keyboard users can focus a separator
and use the arrow keys. Collapsing panels gives their space back to the document
without clearing editor history, test selection, or captured simulation state.
On mobile, the existing full-panel navigation provides access to the same content;
**Output** opens test results and blueprint import/export in the lower workspace.
The mobile header gives the document tabs their own horizontally scrollable row.
On desktop, the compact top row places CombLang at the Files column, document tabs
in the center, and the selected prototype environment with its Load action at the
right.
Source search results appear in the schematic only after **Find in schematic** is
explicitly requested. On mobile, the same CodeMirror editor is selected by default;
line wrapping is off unless the user changes the editor settings.

The catalog retains exact Entity/Producer facet ownership and standalone Producer
identities. Network participant lists are derived from the complete compiled
artifact, not only the currently visible scene. Current Values distinguish
observed empty buses from missing or unavailable ticks and Networks. Test
snapshots never supply Live values.

## Shared provenance

One physical combinator must keep its creation origin through instrumentation,
runtime materialization, EG/NCIR, rendering, and blueprint export. Retain file and
source revision, creation expression span, enclosing declaration/attachment,
dynamic call/loop instance path, and the origin of each explicit placement call.
Placement needs its own AST/call/argument spans in addition to evaluated numbers.
These spans must refer to the original TS, not generated JS.

A source line is not an entity ID. One expression may create intermediate
combinators, loop iterations, or repeated function instances. Aliases may instead
refer to the same physical entity. Runtime IDs identify instances within an
execution; do not persist them as stable source-edit keys across compilations.
Cross-revision edits need re-resolved anchors and explicit ambiguity checks.

## Line comments as descriptions

Support automatically carrying associated `//` comments into combinator
descriptions, without treating comment text as executable instructions. Collect
comments from the original source before TS erasure. Associate only a trailing
`//` comment on the creation site's line and a `//` comment on the immediately
preceding physical line. For multiline expressions, use the line containing the
creation site's first token, not a later `.to`, `.at`, or closing bracket. Blank
lines, intervening code, and block comments break association; do not collect an
arbitrary preceding comment block or copy the nearest comment to every entity.
If both permitted comments exist, join the preceding text and trailing text with
one newline.

For a unique producer site, its associated comment can describe every generated
instance, including instances from a loop. Shared text does not make those
instances identical. Several producers on one statement, intermediate arithmetic
nodes, function header comments, and mixed declaration lists need an explicit
association policy before automatic export. Unassociated comments must not be
silently reassigned. Preserve the associated text's order and readability; an eventual
explicit description takes precedence over inferred comments.

Descriptions are entity metadata, not circuit signals or executable configuration.
They must not change topology, ticks, or ownership. Show the resulting description
in inspection and verify the appropriate native entity description field through
blueprint round trips before claiming Factorio export compatibility. Treat text as
plain text in the UI. Automatic export also needs a visible opt-out so private
source comments are not unknowingly included in shared blueprints.

## Source navigation and bounded placement editing

The current schematic navigates Entity and Producer-facet selections through
their recorded creation spans and shows the retained instance path. The selected
device inspector separately shows effective physical x/y/direction and any
captured placement origin. **Go to source** uses creation origin; **Go to
placement** uses the executed `.at` call span. Placement navigation is available
only for the current source/profile/build and a span accepted by
`sourceNavigationRange`. Missing, foreign, stale, or inherited origins do not
redirect to a nearby creation span. Source navigation never changes semantic
schematic coordinates or source text.

When one executed source site places several physical instances, the inspector
shows that count and the instance path. For a current Live workspace selection
with a physical placement, the inspector also offers compact x/y fields and
**Preview**, **Cancel**, and **Apply**. Preview is available only when the exact
recorded source site is one direct, non-optional `.at(...)` call in the current
file, its receiver and all argument spans match the parsed TypeScript AST, and
the site creates exactly one physical instance. The two coordinate arguments
must be numeric literals or unary signed numeric literals whose values match the
selected physical placement. A value obtained at runtime is not evidence that
its source expression is a literal.

Preview shows the current physical coordinates, requested coordinates, and a
bounded before/after call. Apply rechecks source text and revision, profile,
build, selection, instance count, origin, and literal slices immediately before
replacing only the x/y literal ranges. It preserves the direction expression or
an omitted direction, as well as all source outside those literal nodes. It does
not infer Factorio reach, round coordinates, or alter semantic schematic layout.
An omitted direction remains omitted; the editor does not insert a default `4`.
If a comment lies inside a signed literal expression and replacing it would
remove that comment, the form is declined.

Variables and parameters, arithmetic or wrapped expressions, spread arguments,
optional/computed/extracted calls, missing `.at` calls, stale or foreign origins,
unknown site counts, and sites shared by loops or helper invocations are
unavailable. They leave the source unchanged. Editing a missing call, shared
generator, or expression is outside this slice.

Apply goes through the normal source-change and compile pipeline once. The
schematic remains stale until that compilation completes; a compile error does
not roll source back. **Undo placement edit** is available after Apply in both
editor modes and remains reachable from the Source toolbar if the selection
inspector closes. It applies the exact inverse only while the complete resulting
source and source-edit identity still match; any later source edit or import
clears it. CodeMirror also records the range batch as one isolated ordinary
history step. No claim is made about browser-native textarea undo.

In the Source editor, **Find in schematic** reads the current CodeMirror or
native-editor selection without changing it or compiling. A caret matches a
recorded nonempty half-open span (`start <= caret < end`); a nonempty selection
matches every recorded span it intersects. A single physical object is revealed
directly. When several objects match, the Schematic shows a paged chooser grouped
by each exact recorded source span, with the recorded origin contexts and common
instance-path prefix. A physical object with multiple matching origins appears
in each applicable source group but remains one object in the overall match
count. Selecting an instance reveals that exact catalog identity. Missing,
foreign-file, out-of-range, or stale provenance produces no nearest-line fallback;
the workbench reports that no current source match is available. The chooser is
cleared when its source, profile, or concrete workspace build becomes stale.

These source-expression groups are navigation aids only. They do not collapse
the diagram, combine electrical nodes, invent parent instances, or change Live
and Test inspection contexts. Filtering and paging the chooser keep keyboard
focus in place, and the chooser returns to the Source editor without altering
the editor selection or undo history.

One expression may create intermediate combinators, loop iterations, or repeated
function instances. Multiple diagram objects may therefore highlight the same
source expression while remaining separately selectable. Navigation always
uses the current source snapshot. Placement editing remains disabled for shared
sites.

## Out of scope

Drag-to-source editing, physical drop editing, `.at` insertion, variable or
expression editing, shared-generator edits, per-instance overrides, and
wire-reach checks are not implemented here. Camera movement and display routing
must never change source or blueprint positions.

## Acceptance cases

- Unique direct literal `.at` calls, explicit direction expressions, omitted
  direction, and negative coordinates are covered by the source-edit tests.
- Variable/parameter/expression coordinates, helper sites producing multiple
  instances, spread and optional calls, stale identity, and foreign origins are
  rejected without source edits.
- Recompiled standalone Producer and linked Entity artifacts retain topology,
  receive the requested physical coordinates, and export no placement-origin
  metadata.
- Physical-scene tests compare positions, footprints, owners, and exact endpoint
  tuples with the accepted blueprint projection; display routes preserve the
  exported edge set and expose bounded-work failures.
- View callbacks retain owner selection, search reveal, and continuous camera
  state without another source replay or blueprint export; a 10,000-entity fixture
  bounds viewport DOM materialization.
- Browser, touch, editor visual layout, and native Factorio acceptance remain
  separate checks; they are not established by these source and adapter tests.
