# Kinetic Studio for Claude

This plugin lets Claude build, animate, inspect and export 3D models in [Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/). Claude works in a Studio window on your computer. You see each change, and you can edit the model at the same time.

## What you need

- Claude Code, or a Cowork session that runs on your computer. A cloud project thread that is linked to your computer can also use the tools. Chat does not start local tools.
- Google Chrome or Microsoft Edge.
- Node.js 20 or later.

## Install

Get a copy of the `plugin` folder from the repository. Then use one of these methods.

- **Claude Code, for one session:** `claude --plugin-dir path/to/plugin`
- **Your Claude account:** make a zip file of the folder. In Claude, select **Customize → Plugins → Add → Upload plugin**.

Then ask for a model:

> Build a hand-cranked piston with a 20 mm stroke. Show it to me at four crank angles.

## What it does

A small local server opens Studio in its own browser window on the first tool call. It passes Claude's calls to the tools that Studio registers in its page. The website itself does not change, and other WebMCP hosts continue to work.

The window has its own browser profile, so it does not show projects from your usual browser. Move a project with a `.kinetic` file. The window closes when the Claude session ends, and your last project returns the next time.

If two Claude sessions use Studio at the same time, the second one gets a separate window with separate projects.

## Data

- Projects stay on your computer in `~/.kinetic-studio`. Uninstalling the plugin does not delete them. Delete that folder to remove them.
- The window loads Studio from GitHub Pages. Catalogue searches and imports can contact other sites, as in the normal app.
- Studio pictures that Claude takes are also saved in `~/.kinetic-studio/pictures`, so that Claude can show them to you. The plugin keeps the newest 100.
- Claude receives the project details and pictures that it asks for.
- The server opens no network port. It controls the browser through a private pipe.

## Settings

Set these environment variables before you start Claude.

| Variable             | Purpose                                                                     |
| -------------------- | --------------------------------------------------------------------------- |
| `KINETIC_CHROME`     | Full path of the browser file, if it is not in the usual place              |
| `KINETIC_STUDIO_URL` | Another Studio address, such as a local build                               |
| `KINETIC_HOME`       | Another folder for projects and the saved tool list                         |
| `KINETIC_HEADLESS`   | `1` runs with no visible window. This is automatic on Linux with no display |

## Development

Run `npm run plugin:tools` after a change to Studio's tools. It builds Studio and refreshes the saved tool list, which Claude reads before the window opens. `tests/browser/plugin.spec.mjs` fails if the list is out of date.

GPL-3.0-or-later. See [LICENSE](LICENSE).
