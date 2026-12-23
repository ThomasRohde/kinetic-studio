# Kinetic Studio 2.6.0 · Unattended Sessions

[Open Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/) · [Session guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.6.0/docs/unattended.md) · [Licence notices and corresponding source](https://thomasrohde.github.io/kinetic-studio/licenses.html)

A connected agent can now model several assets one after another while you are away. You start the session once, choose one output folder and list the sites that the agent can import from.

## What changed

- **Save to your folder.** The agent writes finished GLB, animated GLB, game and project files to the folder that you chose. Studio adds a number to a name that is in use and never replaces a file.
- **Import from permitted sites.** The agent can import GLB, PNG, JPEG, WebP, WAV and MP3 files from the exact sites on your list. Studio uses HTTPS, refuses redirects and applies the usual size and content checks.
- **Start the next asset.** The new `project_session` tool saves a checkpoint and opens an empty project. It stops if a finished file is not saved.
- **Read the log.** Studio records each save, import and new project in the output folder, with sizes, SHA-256 values, addresses and declared licences.

Select **File and projects → Unattended session…** to start. **Stop session** stays in the toolbar while the session is active.

## Compatibility

Existing projects open without migration, and the project format is the same. Without a session, the export and import rules are the same as in 2.5. There are now 19 site tools. The independent player and the Three.js adapter did not change. Continue to use [adapter 2.5.0](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.5.0).

## Verification

A complete session ran in Ternlet with a real folder on Windows: two project changes, four saved files, two imports and the refusal checks. The host asked for no approvals in that run. The run used the first version of this feature. Later review fixes for source records, session changes and revision checks have automated tests only.

## Remaining limitations

- The browser must support saving to a folder, such as Chrome or Edge. Keep the tab open. A reload ends the session.
- The agent declares each licence, and Studio cannot verify it. Check the log and the evidence pages before you publish the assets.
- Many sites do not permit downloads from a browser. Save those files yourself and import them in the editor.
- A game export leaves out named actions unless the agent lists them in `actionIds`. Studio does not warn about this yet.
- The built-in walnut texture is GPL-3.0-or-later. Check that this licence suits your game before you use it.
- A browser host can still ask for its own approval before a tool call.

See the [2.5 release notes](https://github.com/ThomasRohde/kinetic-studio/blob/v2.5.0/docs/release-notes-2.5.md) for game export limits.
