# Kinetic Studio for Claude

This plugin lets Claude build, animate, inspect and export 3D models in [Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/). Claude works in a Studio window on your computer. You see each change, and you can edit the model at the same time.

## What you need

- Claude Code, or a Cowork session that runs on your computer. A cloud project thread that is linked to your computer can also use the tools. Chat does not start local tools.
- Google Chrome, Microsoft Edge or Brave. Windows includes Edge. On macOS, Safari cannot run the plugin's window.
- Node.js 20 or later.

## Install

**Claude Code.** Run these commands in a terminal, then start a new session.

```sh
claude plugin marketplace add https://thomasrohde.github.io/kinetic-studio/plugin/marketplace.json
claude plugin install kinetic-studio@kinetic-studio
```

To get a new version, run `claude plugin marketplace update kinetic-studio`, then `claude plugin update kinetic-studio@kinetic-studio`.

**Your Claude account.** Download [the zip file](https://thomasrohde.github.io/kinetic-studio/plugin/kinetic-studio-plugin.zip). In Claude, select **Customize → Plugins → Add → Upload plugin**. Upload the new file again to get a new version.

Use one method only, or Claude can load the plugin twice.

Then ask for a model:

> Build a hand-cranked piston with a 20 mm stroke. Show it to me at four crank angles.

## What it does

A small local server opens Studio in its own browser window on the first tool call. It passes Claude's calls to the tools that Studio registers in its page. The website itself does not change, and other WebMCP hosts continue to work.

The window has its own browser profile, so it does not show projects from your usual browser. Move a project with a `.kinetic` file. The window closes when the Claude session ends, and your last project returns the next time.

On Windows and macOS, Studio opens in your default browser if that is Chrome, Edge or Brave. If not, the plugin uses Chrome, then Edge. Your projects then stay with that browser, also if you change the default later. To start again with another browser, export your projects, close Studio and rename the folder `~/.kinetic-studio/profile`.

If two Claude sessions use Studio at the same time, the second one gets a separate window with separate projects.

## Data

- Projects stay on your computer in `~/.kinetic-studio`. Uninstalling the plugin does not delete them. Delete that folder to remove them.
- The window loads Studio from GitHub Pages. Catalogue searches and imports can contact other sites, as in the normal app.
- Studio pictures that Claude takes are also saved in `~/.kinetic-studio/pictures`, so that Claude can show them to you. The plugin keeps the newest 100.
- Claude can import a WAV, MP3, PNG, JPEG, WebP or GLB file from your computer into the open project with `studio_import`. It names one file by its full path. The file goes to the Studio window only.
- In a hidden window, Claude can save models and projects in `~/.kinetic-studio/output` without asking. It cannot replace or delete a file that was there before, choose another folder or import from a web address. In a visible window, Claude can save files only after you start an [unattended session](../docs/unattended.md).
- Claude receives the project details and pictures that it asks for.
- The server opens no network port. It controls the browser through a private pipe.

## Settings

Set these environment variables before you start Claude.

| Variable             | Purpose                                                                     |
| -------------------- | --------------------------------------------------------------------------- |
| `KINETIC_CHROME`     | Full path of the browser file, to use a different Chromium browser          |
| `KINETIC_STUDIO_URL` | Another Studio address, such as a local build                               |
| `KINETIC_HOME`       | Another folder for projects and the saved tool list                         |
| `KINETIC_HEADLESS`   | `1` runs with no visible window. This is automatic on Linux with no display |
| `KINETIC_NO_SANDBOX` | `1` starts Chrome without its sandbox. Chrome needs this to run as root     |

The Chrome sandbox protects your computer from harmful web pages. Set `KINETIC_NO_SANDBOX` only in a container that you trust.

A local build must be served below its base path, such as `http://127.0.0.1:4173/kinetic-studio/`.

## Development

To try local changes, run `claude --plugin-dir path/to/plugin`. The [site build](../scripts/plugin/pack.ts) packs this folder into the zip file and the catalog. Increase `version` in `.claude-plugin/plugin.json` with each change, because Claude Code updates only when the version changes.

Run `npm run plugin:tools` after a change to Studio's tools. It builds Studio and refreshes the saved tool list, which Claude reads before the window opens. `tests/browser/plugin.spec.mjs` fails if the list is out of date.

GPL-3.0-or-later. See [LICENSE](LICENSE).
