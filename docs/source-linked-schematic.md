# Source-linked schematic editing

The workbench includes a read-only Live workspace schematic with source
navigation for objects that have a valid source span. It is a bounded view of
the current concrete compilation, not a general schematic-to-source editing
plan. Automatic comment export and drag-to-source write-back are not implemented.

## Read the Live workspace schematic

Open **Schematic** beside Source, Tests, and Blueprint JSON. Select an Entity,
producer, or network with a pointer or keyboard. The Values panel shows its
available configuration, recorded connector bindings, network color, aliases,
and source instance path. Network declarations navigate through their own
recorded IR provenance. **Go to source** selects the exact recorded source span
in the current source editor. The action is disabled when provenance is missing,
belongs to another file, or the source/profile has changed since the artifact
was built. Selection does not compile the source.

Use **Find topology** to switch between Devices and Networks, then search by
identity, label, producer kind, color, resolved alias, or recorded origin. Kind
and color filters apply to the complete compact catalog, including objects beyond
the current diagram page. Results show at most 50 rows at a time; selecting one
reveals its exact identity in the existing schematic and Values inspector. Entity
producer facets remain part of their owning Entity, while standalone Producers
have their own entries. Expand a result's Details to read its full identity and
recorded origin. Search updates do not take focus away from the search field.

Selecting a Network also shows its recorded signals at the selected Live tick.
Signal names include quality, and the list can be filtered and paged in groups of 50. An observed empty bus means every absent signal is zero for that captured
sample; a missing tick or Network is reported as unavailable. New step, reset,
and state-edit samples refresh the selected values from the current simulation
timeline. Stale workspace selections are cleared when their source, profile, or
concrete build identity changes. Test snapshots remain a separate inspector
context and do not supply these Live values.

The selected Network's Participants section indexes its recorded Entity bindings
and standalone or Entity-faceted Producer network references across the compiled
artifact, not only devices drawn on the current page. It lists at most 50 exact
participant identities at a time; each link reveals the owning device or
Producer even when it belongs to another device page. Selecting a schematic
object deliberately opens Values. Paging or refreshing that object's details
does not change the active document or mobile panel. **Return to schematic**
activates the Schematic document, including after **Go to source** opened Source.

The legend distinguishes red and green network incidences, explicit mandatory
circuit wires, and copper wires. Networks are shared junctions, not all-pairs
device links. Off-page and unavailable endpoints remain marked as clipped. The
diagram does not claim Factorio wire reach or physical placement from its layout.

The view lays out at most 16 devices, 24 networks, 120 incidences, and 120
physical wires at a time. Overview scenes allocate at most 4,000 port entries,
with a 250-entry budget per visible device. Focus pages one device's recorded
ports and logical connections in windows of 120; its compact identity indexes
can grow with the scanned bindings, while scene, layout, and DOM entries remain
bounded to the visible window. The Values panel lists every port in that window
as an individually expandable row, including full native connector IDs. The
Participants section is independently paged from the complete compact catalog,
so an off-page network can still reveal its recorded participants. Device port
links reveal the exact Network identity. Tests continue to use their own snapshot
and do not replace the Live workspace schematic.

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

Schematic drag, physical drop editing, `.at` insertion, variable or expression
editing, shared-generator edits, per-instance overrides, layout algorithms, and
wire-reach checks are not implemented here. A schematic-only arrangement must
not silently change source or blueprint positions.

## Acceptance cases

- Unique direct literal `.at` calls, explicit direction expressions, omitted
  direction, and negative coordinates are covered by the source-edit tests.
- Variable/parameter/expression coordinates, helper sites producing multiple
  instances, spread and optional calls, stale identity, and foreign origins are
  rejected without source edits.
- Recompiled standalone Producer and linked Entity artifacts retain topology,
  receive the requested physical coordinates, and export no placement-origin
  metadata.
- Browser, touch, editor visual layout, and native Factorio acceptance remain
  separate checks; they are not established by these source and adapter tests.
