# Kinetic Studio 2.7.0 · Claude Plugin

[Open Kinetic Studio](https://thomasrohde.github.io/kinetic-studio/) · [Plugin guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.7.0/plugin/README.md) · [Session guide](https://github.com/ThomasRohde/kinetic-studio/blob/v2.7.0/docs/unattended.md) · [Licence notices and corresponding source](https://thomasrohde.github.io/kinetic-studio/licenses.html)

Claude can now build, animate, inspect and export models in a Studio window on your computer. You see each change, and you can edit the model at the same time.

## What changed

- **Claude plugin.** Select **File and projects → Claude plugin…** to get it. Claude Code can install and update it by address. The zip file is for your Claude account. It opens Studio in its own browser window and keeps your projects on your computer.
- **Your default browser.** On Windows and macOS, the plugin uses your default browser if that is Chrome, Edge or Brave. If not, it uses Chrome, then Edge.
- **Save in one call.** In an unattended session, an agent can export a file and write it to your folder in one call. If a long export is not ready after 25 seconds, the agent collects it with a second call. The response includes the export warnings.
- **Missing actions.** An animated export now warns when the project has named actions and none is selected.
- **Walnut licence.** The material library and the agent guide show that the walnut texture is GPL-3.0-or-later before use.

## Compatibility

Existing projects open without migration, and the project format is the same. The 19 site tools keep their names, and calls from 2.6 still work. The independent player and the Three.js adapter did not change. Continue to use [adapter 2.5.0](https://github.com/ThomasRohde/kinetic-studio/releases/tag/v2.5.0).

## Verification

An early plugin version built a piston on Windows in Claude Code with the correct 20 mm stroke. Installation by address passed on Linux with a local server. The one-call save, the action warning and the licence text have automated tests. They have not run in Ternlet.

## Remaining limitations

- The plugin needs Node.js 20 or later and Chrome, Edge or Brave. It has not been tested in Cowork or with Brave. The default-browser choice has not been tested on a real Windows or macOS computer.
- Use one installation method only, or Claude can load the plugin twice.
- The plugin window has its own browser profile, so it does not show projects from your usual browser. Move a project with a `.kinetic` file.
- An unattended session ends when you reload the tab. The agent declares each licence, and Studio cannot verify it.

See the [2.6 release notes](https://github.com/ThomasRohde/kinetic-studio/blob/v2.6.0/docs/release-notes-2.6.md) for the other limits of unattended sessions.
