# Opening a local collection

The regular File and projects → Import project file and Living Worlds → Models → Import GLB or glTF buttons work without a collection. If a browser host cannot present a file chooser, start a read-only local preview from the source distribution. This also helps when reviewing several different files side by side.

First build the local app. Keep source projects and models **outside** the build directory.

```sh
npm ci
npm run build
npm run collection -- --project public/examples/operator.kinetic.json --model public/living/Stag.glb --port 5198
```

Open the private session link printed by the command on this computer. Choose **File and projects → Local collection**. Check the name, size and first 12 digits of the SHA-256 hash. **Preview** runs the normal model import checks and shows the turntable. **Place model** changes the project. **Open copy** validates the project, saves the previous scene where possible and opens a new working copy with its own ID. Existing originals stay unchanged. These controls are available only in the local session.

- Repeat `--project` for JSON or .kinetic files, or `--model` for self-contained GLBs. For a multi-file glTF, use the normal chooser and select all companion files together. Up to 32 entries and 128 MiB total, within each importer's limits. Optional `--dist` selects another **built** Studio folder.
- The process holds the listed bytes in memory from startup. Edited disk files require restarting the preview. No file browser, remote URL importer or write endpoint is provided. Metadata shown before selection includes base names, types, sizes and checksums. File contents are fetched on selection and checked against the full hash.
- The preview binds to 127.0.0.1. Use a trusted workstation. Keep the link private. The link fragment enables the session in the tab and is removed from the address bar. Refresh drops access to the collection. Open the link again to reconnect. Stop the process with Ctrl+C to end access. Like every local project, an imported copy can persist in browser storage after the server stops.
- Keep the distribution folder public-safe. Its normal static contents are available on the port. Never place private material in it. The published application neither runs this command nor requests a collection.
