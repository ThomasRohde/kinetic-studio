# Kinetic Studio 2.8.0 · Real Sound

[Open Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/) · [Sound guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.8.0/docs/sound.md) · [Clearance guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.8.0/docs/articulation.md) · [Plugin guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.8.0/plugin/README.md) · [Licence notices and corresponding source](https://thomasrohde.github.io/kinetic-studio/licenses.html)

Mechanisms can now sound like real metal parts in a real room, and an agent can check a sound that it cannot hear.

## What changed

- **Machine voices.** Give a part the voice of a ratchet, gear, clock escapement, latch, tap, spring or wing. A spring gets tighter while a key turns.
- **A place for the sound.** Put the mix in a cabinet, room, workshop or hall. The microphone can follow the camera.
- **Sound check.** `sound_inspect` detail `check` finds piercing, hollow and repeated sounds, clipping, gaps and stereo faults, each with its time.
- **Soundtracks.** Put up to eight stereo recordings on the timeline. Export the time of every sound event, so that music can follow the machine.
- **No silent surprise.** Studio tells you when a project has no sound. You see it in the Sound tab, when you select **Enable sound**, and before you export a movie.
- **Shorter collision answers.** A clearance search gives one line for each pair of parts, with the depth, the point and the time range. Store the overlaps that you intend as fits.
- **Smooth keys.** The `spline` key curve draws one smooth line through all its keys.
- **Linkage faults.** `scene_validate` reports a linkage that does not reach its target.
- **Claude plugin 0.1.9.** A hidden window saves files to its own folder with no person present. `studio_import` puts a sound, image or model from your computer into the open project.

## Compatibility

Existing projects open without migration and keep their sound. A project that uses the new sound settings, fits or `spline` keys is saved as format v4, and earlier versions of Studio refuse it. The 19 site tools keep their names. A clearance search now returns one line for each pair. Set `detail:"positions"` for the earlier list. The Three.js adapter did not change. Continue to use [adapter 2.5.0](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.5.0).

## Verification

The new voices were set against a recording of a real ratchet. The sound check named the same two piercing passages as a blind listener. The voices, rooms, soundtracks, clearance answers and silence warnings have automated tests.

## Remaining limitations

- The sound check measures risks. It does not decide if a sound is good, so listen before you publish.
- Studio does not write music.
- Fits have no controls in the editor, and they do not follow linked assembly occurrences.
- A clearance search samples the motion. It does not prove that a motion is clear.
- The plugin has not been tested in Cowork or with Brave.
