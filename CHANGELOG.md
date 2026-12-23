# Kinetic Studio changelog

## [2.8.0 · Real Sound](docs/release-notes-2.8.md) · 2026-12-23

- The [Claude plugin](plugin/README.md) can save models and projects with no person present. In a hidden window, it gives Studio one output folder, `~/.kinetic-studio/output`. A visible window keeps the present rule: you start the session.
- The save response gives the folder.
- The plugin explains at once why Studio cannot start: Chrome runs as root, or the page address does not agree with the base path of the build. `KINETIC_NO_SANDBOX=1` starts Chrome without its sandbox, for containers that you trust.
- An open clearance search gives [one line per pair](docs/articulation.md#how-to-read-the-report): the worst state, the depth of the overlap in mm, the point and the time range. Set `detail:"positions"` for the earlier list. One request can have 96 sample times.
- A mesh search looks again between the samples where each pair is nearest.
- Store [intended fits](docs/articulation.md#intended-fits) in the project. Checks still measure them, and report an overlap that is too large.
- The new `spline` key curve draws one smooth line through all its keys.
- `scene_validate` reports linkages that do not reach their target.
- `sound_inspect` detail `check` measures [what an agent cannot hear](docs/sound.md#check-a-sound-that-you-cannot-hear): piercing, hollow and repeated sounds, clipping, silence, loudness and stereo faults, each with its time. It can draw one picture of the whole take, and it can check an imported recording.
- [Contact voices](docs/sound.md#make-a-mechanism-sound-real) make a ratchet, gear, clock, latch, tap, spring or wing sound like real metal parts. A spring can get tighter while a key turns.
- A mix can stand in a [cabinet, room, workshop or hall](docs/sound.md#place-it-in-a-room). The microphone can follow the camera.
- Put up to eight stereo recordings on the timeline. They can make way for the machine.
- Export the [time of every sound event](docs/sound.md#compose-with-the-mechanism), or one layer of the mix.
- The plugin's `studio_import` tool puts a sound, image or model file from the computer into the open project.
- Projects that use none of these keep their sound.
- Studio tells you when a project has no sound: in the Sound tab, when you select **Enable sound**, in the movie export and in `sound_inspect`. Before, a silent movie gave no warning.

## [2.7.0 · Claude Plugin](docs/release-notes-2.7.md) · 2026-12-23

- The [Claude plugin](plugin/README.md) opens Studio in its own browser window and gives Claude Code and local Cowork sessions the live site tools, with a modeling skill.
- Get the plugin from **File and projects → Claude plugin…**. Claude Code can install it by address, and the zip file is for your Claude account. The site build packs both from the released code.
- On Windows and macOS, the plugin opens Studio in your default browser if that is Chrome, Edge or Brave. If not, it uses Chrome, then Edge. Projects from an earlier version stay with their browser.
- In an [unattended session](docs/unattended.md), `project_export` action `save` can export and write a file in one call. Supply `format`, `options` and a name.
- An animated export now warns when the project has named actions and none is selected.
- The material library and the agent guide show the GPL-3.0-or-later licence of the walnut texture before use.

## [2.6.0 · Unattended Sessions](docs/release-notes-2.6.md) · 2026-12-23

- [Unattended sessions](docs/unattended.md) let a connected agent model several assets with no person present. The owner chooses one output folder and the permitted import sites. Without a session, the rules do not change.
- `project_export` can save a finished GLB, game or project file to that folder. It never replaces an existing file.
- `asset_import` can import a model, image or sound from a permitted site. The agent declares the licence, and Studio records it in the session log.
- The new `project_session` tool reports the session status and opens the next empty project. There are now 19 site tools.

## [2.5.0 · Game Ready](docs/release-notes-2.5.md) · 2026-12-23

- Game exports can instance repeated rigid geometry, protect individual owners and enforce per-level budgets. The report explains each sampled decision and the delivered cost.
- Save independent action masks on the timeline and play, sample, reverse or crossfade named actions. Keep the original single-take workflow by omitting new fields.
- Inspect the encoded job in Studio and WebMCP. Pick a source owner, compare levels, overlay colliders, edit the original box and rebuild after a stale revision.
- Install the typed [Three.js adapter](adapter/README.md) from the release. The player, inspector and separate Gantry consumer share its reader.
- Retrieve authorized game, editable project and WAV results in checked chunks. Manual review remains the default. See the [walkthrough](docs/game-ready.md) and [production evidence](docs/game-ready-evidence.md).

## Web update after 2.4.1 · 2026-12-22

- The [agent workflow](docs/agent-guide.md#start-with-what-already-exists) starts with existing project assets and definitions, then visual model comparison. Parametric geometry remains available for precision and editable designs.
- Catalogue search recognizes more everyday names and includes three more measured CC0 models. The optional pinned Khronos lookup separates additional review links from importable candidates.

## [2.4.1](docs/release-notes-2.4.1.md) · 2026-12-22

- **Project recovery** keeps intact files from a damaged or truncated multi-file glTF asset. Supply only the missing originals. Studio verifies the rebuilt asset before opening the project.
- **Imported animation** now shows clip strips at the same times as playback, including delayed starts, trims, reverse playback and changes in speed. One-shot clips outside the timeline no longer appear at zero.
- **Contact checks** reuse the relative frame when only unrelated objects move. Studio still follows motion on the person, the equipment or a parent of either.

## [2.4.0](docs/release-notes-2.4.md) · Living Worlds

Added editable people, imported animated models, clothing, terrain, wildlife and weather to the mechanical editor.
