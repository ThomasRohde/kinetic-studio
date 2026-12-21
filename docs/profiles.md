# Editable profiles and source diagnostics

A profile is an ordered list of points in millimetres. Use it as the outline of an extrusion, a loft section, a sweep cross-section or a lathe profile. Parameters and profiles live in one source component. Their names are available in subsequent Sculta-Pipe statements.

## Try a mounting plate

Set `kind` to `"source"`, enable `scene: true`, and paste this program as the source. It makes a 64 × 42 mm plate with six through holes and a raised collar around a shallow seat. The collar and plate share a coordinate system. They keep separate finishes when the node uses its source materials.

```sculta
units("mm")
param width = 64
param thickness = 6
param pitch = clamp(width * 0.23, 12, 16)
profile edge = roundrect(width, 42, 7, 6)
profile bolts = bolt_circle(6, pitch, 2.2, 16, 30)
plate = extrude2d(edge, z0=0, z1=thickness, holes=bolts)
  | mat("slate", color=(0.12,0.24,0.32), metallic=0.6, roughness=0.32)
profile hub = ngon(6, 8, 30)
profile bore = ellipse(4, 4, 24)
collar = extrude2d(hub, z0=thickness, z1=thickness+3, holes=[bore])
  | mat("gold", color=(0.94,0.56,0.14), metallic=0.8, roughness=0.23)
```

With WebMCP, ask `studio_describe` for the profiles guide and send its `geometry` to `geometry_eval`. The two parts measure 64 × 42 × 9 mm together. Try a width of 74 and thickness of 8. The result measures 74 × 42 × 11 mm and the bolt circle reaches its 16 mm pitch radius limit.

An assembly can override a literal `param` number such as `width` or `thickness`. Derived values such as `pitch` recalculate from earlier parameters. To change the formula itself, read the owner with `geometry_inspect` using `detail: "editable"` or `"index"`, then use `patchSource` with the exact old text in a revision-bound edit. Line and column numbers start at one. Offsets count UTF-16 code units in the editable text, starting at zero. End offsets are exclusive.

## Reuse a section

The lower section of this housing follows a sampled half ellipse reflected across X. The two endpoints lie on the axis and appear once each. The upper section scales the same 48 points, then twists them by eight degrees. `exact=true` asks the kernel to reject mismatched ring counts.

```sculta
units("mm")
param radius = 30
param rise = 24
profile half = sample(25, 0, pi, radius*cos(t), 18*sin(t))
profile foot = symmetric(half, x)
profile crown = rotate(scale(foot, 0.70, 0.86), 8)
housing = loft([(0,foot), (rise,crown)], exact=true) | smooth(35)
```

For a hollow turned part, use pairs of **radius and Z**. Close the section by repeating its start point. An open section will run back to the rotation axis.

```sculta
units("mm")
param bore = 8
param wall = 4
profile sleeve = close(shift(roundrect(wall, 12, 0.6, 4), bore + wall/2, 0))
bearing = revolve(sleeve, segs=48)
```

## Helper reference

Write a declaration on its own line. Arguments inside brackets or parentheses can continue on following lines. Use `#` for a comment. A name starts with an English letter or underscore, followed by letters, digits and underscores. Declare it once, before use. The constant `pi` is reserved. Native assignments like `profile = [(0,0), (3,0), (0,2)]` keep their usual meaning.

| Expression                                                          | Result                                                                                   |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `ellipse(rx, ry, n=32)`                                             | An XY loop with the given **radii**, starting at positive X.                             |
| `ngon(n, radius, phase=0)`                                          | Regular polygon measured to a vertex.                                                    |
| `roundrect(w, h, r, steps=6)`                                       | Centred rectangle with the given corner radius. Steps are per quarter turn.              |
| `slot(length, width, steps=12)`                                     | Centred horizontal slot. Length includes both rounded ends. Steps are per end.           |
| `channel(w, h, t)`, `ibeam(w, h, web, flange)`                      | A channel opening to positive X and a symmetric I-section.                               |
| `arc(r, start, end, steps)`                                         | Circular arc including both endpoints. Decreasing angles run clockwise.                  |
| `[(x,y), ...]`, `join(path, ...)`                                   | A literal path or a chain with coincident adjoining endpoints merged.                    |
| `symmetric(half, x)`, `symmetric(half, y)`                          | Append a reversed reflection across the named axis. X reflection flips the Y coordinate. |
| `shift(path, dx, dy)`, `rotate(path, angle)`, `scale(path, sx, sy)` | Translate, turn about the origin or scale along X and Y.                                 |
| `close(path)`                                                       | Repeat the first point, useful for hollow revolutions. Extrusions close implicitly.      |
| `loops(path, ...)`                                                  | A set of separate inner loops for `holes=`.                                              |
| `bolt_circle(n, pitchRadius, holeRadius, segments=16, phase=0)`     | A set of evenly spaced round holes. Both size arguments are radii.                       |
| `radial(path, n, pitchRadius, phase=0)`                             | A set of rotated inner loops. Each copy first moves along X by the pitch radius.         |
| `sample(n, start, end, xExpr, yExpr)`                               | Sample both expressions at **n** values of local `t`, including both ends.               |
| `periodic(n, start, end, xExpr, yExpr)`                             | Sample a full cycle, omitting the duplicate endpoint.                                    |

All helper arguments are positional. The table shows default values for optional trailing arguments. Helper angles and phases use degrees. The arithmetic functions `sin`, `cos`, `tan`, `asin`, `acos`, `atan` and `atan2` use radians. `rad(90)` converts degrees to radians and `deg(pi)` returns 180.

Parameter and profile expressions accept `+ - * / // %` with parentheses, `sqrt`, `abs`, `pow`, `floor`, `ceil`, `round`, `min`, `max`, `clamp(value, lower, upper)` and `lerp(a, b, t)`. Floor division uses `//`. Interpolation is linear and allows extrapolation. In a sampling expression, `t` denotes the current sample even if an outer parameter has the same name.

## Reading the result

- **Parameter and profile rows** show names, line numbers and evaluated values or point counts. Each profile includes XY bounds and its shortest measured edge. `outline` indicates a closed-loop check, `path` an open chain check and `partial` a bounded crossing check. The kernel still validates the resulting solid.
- **Material and visibility notes** flag possible visible Boolean operands and the first default-material part alongside explicit finishes. A default is valid. Prefix the name and references of a construction solid with `_` to hide it. Omit `scene: true` when only the last solid should be visible.
- **Contact hints** cover direct axis-aligned boxes with known dimensions and positions, repeated literal placements and zero-step patterns. They are local source checks. Use scene interference checks for arbitrary transforms and moving mechanisms.
- **Precision guidance** gives a scale-dependent tolerance for exported coordinates, floored at 0.000001 mm. The bevel starting point is one fifth of the shortest known feature, when sufficiently large. It can be absent on complex solids. Confirm the final result with the kernel and check for clamping.
- **Mesh checks** identify disconnected results, suspiciously thin or unusually scaled parts, empty Booleans and invalid topology. Extend through-cutters beyond both faces. Give adjoining solids a clear overlap for a union or a deliberate clearance for separate parts.

## Limits and interchange

The source remains editable in the project. During evaluation the studio converts parameters to numeric bindings and profiles to native Sculta lists. Subsequent lines keep their original numbers. For use with an external Sculta interpreter, export the expanded Sculta snapshot. Keep the project for later parameter edits.

Each component allows 512 declarations and 32 nested expression levels. A path or generated set uses up to 4,096 points. One program can generate 16,384 points including intermediate arrays, use 200,000 arithmetic evaluation steps and expand to 768 KiB. Radial profile sets allow 128 copies. Profile checks compare up to 64,000 edge pairs across the program. Large programs can share a profile across operations without resampling it.

The workload plan distinguishes known triangle counts from estimates and unknown topology. Its mesh estimate allows 84 bytes per triangle for unshared positions, normals and indices. UVs, tangents, textures and modelling workspace require additional memory. A component allows 400,000 triangles, 1,024 parts, up to 2,048 combined pattern copies and 32 MiB of GLB output. Lower sampling counts on small details or split the component into linked parts.

See [modelling with Sculta](geometry.md) for native operators, units and assembly export.
