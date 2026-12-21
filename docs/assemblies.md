# Build and maintain a mechanical assembly

A master is a real group in the scene. The parts you see below it supply each linked occurrence. Use a single shared solid for a bolt. Use an assembly when the bolt, bearing, spindle, drive and attachment points must move together.

## Model a module

1. Place an empty group at the mounting datum. Model the parts inside it in millimetres. Keep the datum fixed and put the moving pivot on a child. Attach sockets and [constraints](mechanics.md) to the parts that own them.
2. Select the group. In **Object → Reusable assembly** choose **Make master**. Choose **New occurrence** or the mirror control. Position the new group. The master remains visible until hidden.
3. On a copied part, **Occurrence part** leads back to the master. A parameter, visibility, finish or driver change in that panel affects this use. The **Master part** shortcut takes you from a shared source to a copy. Edits to the source affect all copies that still inherit the value.
4. Choose **Dependencies** to check inputs and direct uses. Enable **Include indirect uses** to follow a short chain to a complete machine. Use **Find occurrence** on the master for a specific placement.
5. On the linked root, change **Definition** to exchange the module. Clear obsolete overrides before changing definitions. **Reset overrides** clears phase, finishes, region assignments, dimensions, visibility and driver substitutions. Placement and mirror stay put. **Make independent** retains the current expansion as ordinary editable nodes. It keeps IDs and internal sharing. Named project materials remain shared.

The parent selector and tree drag both follow **Keep world rest pose**. With this on, Studio solves the new local transform for the unanimated rest frame. Children, sockets and the pivot move with it. A nonuniform parent may require shear, which the document cannot represent. Studio rejects that move. Use uniform parent scales or uncheck the option to keep local coordinates. Key values and constraint references remain local to their declared frames. Check moving parents and geared shafts at several times after changing the parent. The setting resets on project open.

## A working WebMCP exercise

Start with a blank project. Call `studio_describe` with `{"topic":"assemblies"}`. Send its returned `commands` to `scene_apply` with the current `projectId` and `revision`. Add `estimate:true` first for cost, then `dryRun:true` for staging, then omit both to commit. A successful commit gives you the next stamp. The exercise builds a roller of radius 8 mm and a mirrored copy of radius 10 mm, 32 mm apart, with the same drive and a 12° offset.

Read each of these with `scene_inspect`.

```json
{"detail":"assemblies","ids":["hub"]}
```

```json
{"detail":"dependencies","resource":{"kind":"assembly","id":"bearing"}}
```

```json
{"detail":"world","ids":["roller","rear:roller"],"time":1}
```

The local Z rotations at 1 s are 32° and −44°. Run the following as the `commands` of a second stamped edit. The copy keeps its own diameter and the master gains a stock code in its name.

```json
[
  {"op":"update","id":"roller","patch":{"name":"Roller 16 · R16"}},
  {"op":"occurrence","id":"rear","patch":{"phase":30,"parameters":{"roller":{"radius":12}}}}
]
```

Use `scene_inspect` with `detail:"nodes"` and the two roller IDs. Verify radii 8 and 12 and names before continuing. On a simple group move, send `{"op":"reparent","id":"rear","parentId":null}` to keep world rest, or `{"op":"update","id":"rear","patch":{"parentId":null}}` to keep local values. Create both parents before the move. To detach, send `{"op":"detachAssembly","id":"rear"}`. Edit `rear:roller` directly after detaching.

## What stays linked

- `defineAssembly` registers one `rootId` per definition `id`. `instantiate` takes a new `id`, `definitionId`, optional name, parent, transform, visibility, mirror and overrides. The occurrence root owns its own placement. Its rotation, scale, pivot and semantic metadata initially come from the master unless the transform is supplied. Subsequent changes to root placement are independent.
- Children retain their hierarchy. A member such as `shaft` becomes `rear:shaft`. Nested paths such as `bank35:mount2:dot` are legal. Keep prefixes short and unused. IDs including all prefixes are limited to 96 characters. Moving or renaming an existing member within the same branch preserves that identity. Replacing a definition preserves the occurrence root and surviving member paths.
- The graph expands tracks, attachment points, constraints, child emitters and ordinary parts at commit. Internal targets remap to the corresponding copy. External resources keep their IDs. An emitter on the master root stays there. Bodies, joints, baked simulations, pins and selection sets are project-level data. Author any additional bodies or selection sets explicitly after expansion.
- `occurrence.patch` replaces each supplied dictionary as a whole. Read existing values before editing. `materials` maps member ID to a named material. `regions` maps member ID to a map of part names and materials. `visibility` maps IDs to booleans. `parameters` accepts an existing numeric primitive dimension or a named literal `param`. `drivers` maps an internal link, gear or crank track ID to another driver node. Use `{}` to clear one dictionary.
- A phase offset applies to spin, orbit and oscillation in degrees. Absolute keys keep their own times. Author a different time sequence by making a copy independent.
- The master owns the linked subtree. To remove an in-use child, inspect the impact and pass `propagate:true` on `remove`. Outstanding references can still block removal. Detach or replace uses before `undefineAssembly`. Stop sharing before deleting the registered master group.
- An edit can contain up to 1,000 commands. The expanded document can hold 12,000 nodes, 8,000 tracks, 512 definitions, 2,048 occurrences, 24 nested occurrence levels and a hierarchy depth of 64. The 16 MiB compact document limit applies as well. Prefer sharing an owner over repeating large numeric variants. Expansion checks its own growth before the full document check. Imports rederive linked parts and reject inconsistent saved copies.

## Handedness

A mirror across X reverses local X positions, pivots, socket offsets and mesh winding. A rotation about X retains its sign. Y and Z rotation signs reverse. The same rule cycles for Y and Z. More generally, positions transform by reflection F and axial components by −F. This preserves the direction of local motion without negative node scales.

A mirror reflects a point in a copied frame. A world point, an external node offset or an external socket still identifies the same physical feature. A pulley in a copied frame reverses wrap and mirrors its axis. A pulley referenced on a shared external frame retains its original axis and wrap. Use one handed frame for a mirrored planetary set. Repeating the same mirror on a solid cancels it. Two different nested mirror axes on one solid require baking the first reflection into its source.

## Change a line in a long recipe

Use `geometry_inspect` with `detail:"index"` to find source owner definitions. Read `detail:"editable"` to get the raw text. Page offsets for text are UTF-16 code units. A definition ends at its statement boundary, including continued pipes. A trailing emission is outside that statement. Use an exact literal match on the source owner.

```json
{"op":"patchSource","id":"axle","definition":"right","find":"8,2","replaceWith":"8,3"}
```

This command changes only `right` in a program containing `left = cyl(8,2)` and `right = cyl(8,2) | move(0,0,5)` on separate lines. Without a definition, both occurrences match and the edit fails. An explicit absolute `offset` must point to the exact expected text within the selected range. Read the new revision after a conflict. For repeated customization, consider [named profile parameters](profiles.md).

## Reproduce the scale check

Set `STUDIO_URL` to the local preview including `/kinetic-studio/` and `OUT` to a fresh output directory. Run `node scripts/production/assembly.mjs --array` with Chrome installed. The script builds a capstan bank through native WebMCP and changes phase and finish through visible controls. It then parents the module in place and links 35 more banks. One indicator edit reaches all 144 positions. A UI download and file-picker import must preserve the pose of the last mirrored drive. The regression also checks 4,356 objects, 4,032 solids and 827,712 triangles. The complementary unit test covers 432 articulated wheels, 4,392 nodes and a deliberately oversized recipe expansion.
