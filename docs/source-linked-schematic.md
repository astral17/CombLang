# Physical schematic and source-linked inspection

The read-only Schematic view uses the same accepted native blueprint projection
and detached presentation sidecar as Blueprint JSON. Native entity positions,
directions, and wire tuples remain the source of truth; the drawing applies a
separate display transform and approximate contact geometry. A
detached sidecar keeps emitted `entity_number` values associated with their
physical Entity and Producer owners, and records resolved Network identities at
native contacts. The sidecar is not included in exported blueprint JSON. Creating
or navigating the view does not replay source or export another blueprint.

## Read the physical schematic

Open **Schematic** beside the source and test-code tabs. Blueprint export is in
the lower workspace beside test output and blueprint import. The display uses a
1.375-unit center pitch for each native tile. Directional combinators use
display bodies 1.5 tiles long and 0.625 tiles wide. The gap gives wires room to
leave adjacent ports. Grid crosses mark native tile corners and finer points
appear between them as you zoom in. Tile alignment holds for negative and
fractional coordinates. The transform affects only the drawing.
Exported positions, `.at` edits, and wires use native Factorio coordinates.
Constant combinators use a known 1×1 footprint. Arithmetic and decider
combinators and selector combinators use a 1×2 footprint, rotated for the
exported cardinal orientation.
Other prototypes currently use a visibly approximate 1×1 body until a known
footprint is supplied. Pins use the concrete native connector IDs and stable
direction-relative positions. Built-in combinators show input connectors 1/2 and
output connectors 3/4; constant combinators show their output connectors 1/2.
Circuit contacts are square. Inputs have an inward chevron and known unused
ports have a dark fill with a colored outline. Generic device contacts are
shown only when observed in the export. Copper
connectors 5/6 remain distinct. Pin coordinates and non-cardinal orientations are
approximate because blueprint wire tuples identify entity and connector numbers,
not exact socket coordinates.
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
edge identity, endpoint entity numbers, connector IDs, and recorded colors. The
display routes in stable native-edge order, independent of camera movement.
Anchor-to-escape segments are checked against every other physical body; only
the endpoint's own exact port stub may enter its clearance area. Search rejects
reversals and validates the complete path again before drawing.

Routes use sparse orthogonal candidates around indexed display-body obstacles.
The corridor packer assigns local track order and spacing with a bounded DAG
lower/upper-bound solver, then makes up to four repair passes for up to three
conflicting wires per pass. Continuous prefixes are shared only when every wire has the
same native root PortKey; each native wire keeps its own identity and coverage.
After packing, junctions are recomputed from final paths and native contact
components per domain and color. Same-component T/X and overlap events with
three or more incident rays receive a display-only dot; ordinary bends and
crossings between different components do not. Candidate routing rejects foreign
tracks that touch a same-component dot, with local escape candidates for repair.
At eligible crossings of independent groups, a small gap in the lower wire
distinguishes the crossing from a junction. The gap affects only that wire's
drawing. Mandatory red and green circuit lines are solid.

Routing runs as resumable presentation work. Port-degree preparation handles at
most 128 native edges per slice. Each following slice keeps progress for the
active edge search or its finalization, using a default scheduling quantum of
20,000 work units. Normalization, packing, repair, final route validation, and
junction derivation also yield without discarding their state. The view cancels
on artifact replacement, clear, or disposal. Pending or failed display routing
stays local to the Schematic and does not invalidate an accepted source artifact
or its native blueprint export. Congested, blocked, over-budget, or unsupported
display geometry is reported as unresolved. **Exported connections** lists both
ends and lets you inspect the affected contacts. Modeled overlap warnings also
appear on the affected objects. Long routes use their complete display bounds
for viewport culling even when both endpoint bodies are outside the visible area. These approximate routes
do not establish Factorio wire reach, exact sprites, or exact socket placement.

The lower **Debug workspace** has explicit **Live** and **Test** inspection contexts
and a separate **Test output** view. **Import blueprint** and **Export blueprint**
are tools in the left **Files** panel. Opening either tool leaves the current code
or schematic document and debugger context in place; on mobile, the workbench opens
the Files panel for the selected tool. Live simulation controls stay above one
shared data viewport. On narrow screens, controls wrap; History scrolls in both
directions inside that viewport, with the **Tick** column pinned while Network
columns move horizontally. Network paging appears only when the bounded view spans
more than one page.
Recorded test traces remain read-only and retain their run, case, target, and tick
identity while moving between Tests, Schematic, and source or selecting schematic
objects. Selecting a recorded Network in Schematic changes the Test target only
when that exact Network ID exists in the selected trace; otherwise the previous
recorded target stays selected and Schematic explains why. Missing trace values
remain unknown and never fall back to Live values. Selecting a recorded row still
chooses its captured tick. On mobile, Values opens a full scrollable panel rather
than a narrow desktop strip. When no
schematic object is selected, the empty Properties row collapses so the Values
workspace can use the released space; selecting an object restores Properties.
Existing source/profile/build freshness guards remain in force; selecting or
searching a diagram object does not compile source. Browser, touch, and native
Factorio visual acceptance are separate and have not been established by unit
tests.

On desktop, **Files**, **Properties**, and **Debug** beside the document tabs toggle
the surrounding panels. Drag the separators beside Files and Properties, or the
separator above Debug, to resize those panels; keyboard users can focus a separator
and use the arrow keys. Collapsing panels gives their space back to the document
without clearing editor history, test selection, or captured simulation state.
On mobile, the existing full-panel navigation provides access to the same content;
**Output** opens test results, while Blueprint tools open in **Files**.
The mobile header gives the document tabs their own horizontally scrollable row.
On desktop, the compact top row places CombLang at the Files column, document tabs
in the center, and the selected prototype environment with its Load action at the
right.
Source search results appear in the schematic only after **Find in schematic** is
explicitly requested. On mobile, the same CodeMirror editor is selected by default;
line wrapping is off unless the user changes the editor settings.

The catalog retains exact Entity/Producer facet ownership and standalone Producer
identities. Network participant lists are derived from the complete compiled
artifact, not only the currently visible scene. **Live → Values** shows one
captured tick, with Signals down the rows and Networks across the columns,
matching the Network columns in **History**.
Each axis is paged independently. An absent Signal on a captured bus reads as
zero. An unavailable tick or Network has no values to display. Use **Schematic
Network details** for the selected schematic Network's signal search and
metrics. Test snapshots never supply Live values.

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
one newline. On a single-line creation, only whitespace and an optional statement
terminator may follow the source span before the trailing comment; a later chained
`.at` or `.to` call makes that association unsafe. A multiline creation may have
its trailing comment after the first token on the creation start line.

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

The inspector preview reads comments from the exact current source compilation,
displays them as plain text, and clears them when the source changes or the
schematic becomes stale. **Blueprint Export** also offers an unchecked-by-default
**Include source comments** option. When enabled, it adds eligible text only to
the exported entity's `player_description`; it does not change the schematic,
simulation, tests, or bound values. Turning it off restores the ordinary current
payload. The setting is temporary and comment text is not sent to telemetry.

Template exports annotate inside the Worker from its retained source
compilation. An already-bound concrete circuit uses its own projection to build
a separate export document. An annotation or codec-limit failure stays in the
Blueprint Export panel and disables Copy for that payload. Local checks cover
default omission, explicit-description precedence, parameter/configuration/wire
preservation, and JSON/exchange round trips. Acceptance in the native Factorio
game remains pending.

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
shows that count and the instance path. For an eligible object in Live, select
it in Properties, then drag it in the schematic or enter native x/y in **Move
object**. Dragging starts after a short movement threshold, preserves the grab
offset and orientation, and snaps by whole native-tile deltas relative to the
accepted center, including fractional or negative centers. A small ghost shows
the snapped destination. Dropping and **Preview move** use the same candidate
pipeline; numeric fields remain available for keyboard and touch input. The
controls also provide **Cancel** and **Apply**. Editing replaces numeric
literals in a uniquely attributed direct `.at(...)` call. For automatically
placed Constant, operator Arithmetic and Decider expressions with a supported
unique creation site, it can insert `.at(x, y)`. In a linked project, **Apply**
opens and edits the file that owns the placement or creation expression, which
may be an imported module.

Preview compiles the whole candidate project in a separate Worker and shows the proposed
position on the schematic. It checks that topology, configuration, direction
and other authored placements are preserved. Other automatically placed devices
may reflow. You can drag the device again from its preview position. Each drop
replaces the proposed edit and keeps the camera in place. Review any new modeled
overlap for the selected object and confirm the warning before applying.
**Cancel** restores the accepted view. **Apply** rechecks the current source,
profile, build, and selection before editing.

Variables and parameters, arithmetic or wrapped expressions, spread arguments,
optional/computed/extracted calls, stale or foreign origins, unknown site counts,
and sites shared by loops or helper invocations can block editing. The
inspector explains the reason and retains source navigation where available.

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

Dragging a selected eligible device previews a source placement edit; it does
not move the accepted blueprint or write source text. Apply follows the normal
source-change pipeline. Dragging the empty schematic background continues to
pan the camera, and display routing leaves source and blueprint positions
intact.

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
- DOM tests cover automatic and pinned device drags, fractional/negative
  coordinates, zoom, viewport resize, touch pointer events, cancellation, and
  separation from camera pan. Real browser/device behavior, editor visual
  layout, and native Factorio acceptance remain separate checks.
