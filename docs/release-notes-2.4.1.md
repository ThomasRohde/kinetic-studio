# Kinetic Studio 2.4.1 · Living Worlds

[Open Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/) · [Licence notices and corresponding source](https://thomasrohde.github.io/kinetic-studio/licenses.html)

## What changed

- **Project recovery** keeps intact files from a damaged or truncated multi-file glTF asset. Supply only the missing originals. Studio verifies the rebuilt asset before opening the project.
- **Imported animation** now shows clip strips at the same times as playback, including delayed starts, trims, reverse playback and changes in speed. One-shot clips outside the timeline no longer appear at zero.
- **Contact checks** reuse the relative frame when only unrelated objects move. Studio still follows motion on the person, the equipment or a parent of either.

Existing projects open without migration. The project format, WebMCP inputs and outputs, and independent player remain compatible. The [four editable examples, films and credits](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.4.0) are unchanged.

## Remaining limitations

Recovery needs a readable project manifest and exact file contents. Keep the damaged copy until you have saved and reopened a repaired copy. Dense scenes with moving equipment, enabled constraints or baked physics can still be slow. Contact readings sample specific times and can miss gaps between samples.

See the [2.4 guides and other known limitations](release-notes-2.4.md#guides-and-compatibility) for rig, clothing, file chooser and export considerations.
