# FOUNDRY · PX-8 optical pyrometer

![A kiln-orange optical instrument with an iris, enamel dial and woven grip](../public/examples/foundry.webp)

Open **Examples → FOUNDRY** and let the 20-second loop run once. Pause at a time below to inspect a particular detail. This is an original product study. Its pointer and range markings illustrate a reading, with no simulation of radiation, optical performance or instrument calibration.

## Tour the instrument

| Time      | Look for                                                                                                             | Objects in the scene                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 0–4 s     | The red trigger descends, the knurled collar turns and the pointer settles.                                          | `trigger`, `focus`, `needle`                         |
| 4–7 s     | Eight blued and satin leaves open behind the convex glass. Watch the red index move against the stationary bezel.    | `objective`, `blade0` to `blade7`, `barrel`, `crown` |
| 7–10 s    | The pointer overshoots into the hot zone under the domed crystal. Two identical pilot lamps have different emitters. | `instrument`, `scale`, `signal`, `warning`           |
| 10–13 s   | A slotted brass-coloured fastener turns through three detents. The brushed bridge has nine open slots.               | `selector`, `topPlate`                               |
| 13–16.5 s | The coarse green weave changes to a finer ochre braid. The stitches, rolled eyes and retainers are geometry.         | `carry`, `seams`, `wrap`, `clevis`                   |
| 16.5–20 s | A low view from the opposite side returns to the opening composition.                                                | `px8`                                                |

The **Shot editor** holds six shots and seven bookmarks. For the back of the instrument, choose **07 · Service side** in **Camera & background** when exporting a picture. The service cover has five through-slots, a stamped serial plate and four socket heads. The rubber eyecup shares the front objective’s axis.

## Compare the wear on one region

1. Expand **02 · Service panel → Rear connection panel** and select **Service hatch · Removable fuse block**.
2. In **Object → Material regions**, select **lid** with the finish **heat**. Choose **Edit region finish**.
3. In **Surface lab**, keep **Part** selected, open **Age** and choose **Compare clean**. Drag the divider across a slot. Rotate the model to see the brush direction and how the rust affects reflections.
4. Open **Mapping** to see a 101 mm square, planar projection. The mask uses local depth and exposure. A recess hidden behind another surface can share the outer surface’s mask. The orange casting uses box mapping so its finish continues around the shoulder.
5. Choose **Cancel** to leave the recipe intact. To keep an experiment, use **New shared finish** and **Save & assign**. Editing an existing shared finish updates every region using that definition.

For the fabric comparison, open **06 · Carry harness → Sewn palm pad · Technical weave**. Compare the `sleeve` region’s 16 mm technical fabric with the `keepers` region’s 12 mm weave. Their scales are physical repeat distances. The 24 shared finishes include 13 seeded procedural recipes, all generated locally.

## Separate form from finish

Under **03 · Objective → Take-up · Graduated collar**, select **Fluted knurl · Brass end rings**. This one component has eight named regions. The profile cuts 56 flutes into the silhouette. The `grooves` region adds a cylindrical knurl with a 19 mm repeat. The 23° smoothing threshold leaves sharp turns in the profile visible.

Open **Sculta-Pipe**, choose **Go to definition → ridges**, and change `param ridges = 56` to `param ridges = 44`. Choose **Validate** to test the coarser cut, then **Apply source** to keep it. The eight finish bindings and the motion stay attached.

The collar’s Z rotation drives each blade at one third of the input angle. Scrub between 4 and 5.35 seconds. The input moves from −24° to +27° and the opening’s inscribed radius grows from approximately 7.13 to 12.44 mm. The leaves are 0.16 mm thick on staggered 0.20 mm centres. Motion also drives the collar’s friction and detents, selector clicks and two trigger crossings.

## Inspect or edit with WebMCP

Use `geometry_inspect` with `id: "barrel"` and `detail: "regions"` to read the effective bindings. Change the detail to `"parameters"` to find `ridges`. For the amber lamp, inspect `warning` with `detail: "regions"`. The `led` region’s source material is `cyan`, and its local override is `amber`. The two lamps still share the same source mesh, seal, trim and glass.

Read `projectId` and `revision` from `scene_inspect`. Supply them to `scene_apply` with `dryRun: true` and this `commands` array to validate both changes together.

```json
[
  { "op": "patchSource", "id": "barrel", "definition": "ridges", "find": "56", "replaceWith": "44" },
  { "op": "region", "id": "warning", "part": "led", "materialId": "cyan" }
]
```

The example expects the original collar. A dry run changes nothing. To apply the pair as one undoable edit, omit `dryRun` and use the current revision. See [Editable profiles](profiles.md) for the modelling language.

The [recipe](../src/examples/foundry.ts) uses seven ordinary command batches. The [regression tests](../src/examples/foundry.test.ts) compile 30 source components, check the 58 placed solids and 281 named regions, evaluate a native Sculta snapshot, and sample the iris through the complete loop. These checks cover model topology and specific clearances. They do not certify a manufacturable instrument.

## Reproduce the browser checks

Point `STUDIO_URL` at a local production preview, including its trailing slash. Run `node scripts/production/foundry.mjs` with Chrome installed. The script opens the gallery in a disposable profile, tries the two edits above, undoes them together and downloads a project and animated GLB. It reopens the project in a fresh context and compares the service hatch in Surface lab. Add `--film` to encode the 20-second movie with sound at 1280 × 960 and 30 fps. The images, downloads and measurements go to `.test/p23/foundry/browser` or the directory in `OUT`.
