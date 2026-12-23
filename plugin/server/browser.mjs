// SPDX-License-Identifier: GPL-3.0-or-later
// Chooses the browser for the Studio window.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const windowsFolders = (env) =>
  [
    env.PROGRAMFILES || 'C:\\Program Files',
    env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
    env.LOCALAPPDATA,
  ].filter(Boolean)

/** Every usual place for a browser, best first. */
export function candidates(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const folders = windowsFolders(env)
    return [
      ...folders.map((f) => path.win32.join(f, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ...folders.map((f) => path.win32.join(f, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ]
  }
  if (platform === 'darwin')
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
  const folders = (env.PATH || '/usr/bin').split(':').filter(Boolean)
  return names.flatMap((name) => folders.map((folder) => path.posix.join(folder, name)))
}

// These browsers accept the private pipe. Other Chromium browsers are not tested.
const known =
  /^((chrome|msedge|brave)\.exe|(google chrome|microsoft edge|brave browser|chromium)( (beta|dev|canary|nightly))?)$/i

const execute = (file, args) =>
  execFileSync(file, args, {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })

function windowsDefault(env, run) {
  const query = (...args) => {
    try {
      const reg = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
      // The default value's name is translated, so find the data by its type.
      return run(reg, ['query', ...args]).match(/\sREG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m)?.[1]
    } catch {
      return undefined
    }
  }
  const choices = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\'
  // Recent Windows 11 builds use the first key and leave an old value in the second.
  const id =
    query(choices + 'UserChoiceLatest\\ProgId', '/v', 'ProgId') ??
    query(choices + 'UserChoice', '/v', 'ProgId')
  const command = id && query('HKCR\\' + id + '\\shell\\open\\command', '/ve')
  return command
    ?.match(/^"([^"]+)"|^(.+?\.exe)\b/i)
    ?.slice(1)
    .find(Boolean)
    .replace(/%([^%]+)%/g, (all, name) => env[name] ?? all)
}

const macScript = `ObjC.import('AppKit')
const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('https://example.com'))
$.NSBundle.bundleWithURL(app).executablePath.js`

/** The user's default browser, if the plugin can control it. */
export function defaultBrowser(platform = process.platform, env = process.env, run = execute) {
  let file
  try {
    if (platform === 'win32') file = windowsDefault(env, run)
    if (platform === 'darwin') file = run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macScript]).trim()
  } catch {
    // Use a browser from the usual places.
  }
  return file && known.test(path.win32.basename(file)) ? file : undefined
}

const record = (profile) => path.join(profile, 'kinetic-browser')

/** Another browser can damage a profile or fail to read it. A profile thus
 * stays with the browser that made it. */
export function findBrowser(profile, env = process.env, preferred = defaultBrowser) {
  if (env.KINETIC_CHROME) {
    if (!existsSync(env.KINETIC_CHROME)) throw Error('KINETIC_CHROME does not point to a file.')
    return env.KINETIC_CHROME
  }
  let first
  if (existsSync(record(profile))) first = readFileSync(record(profile), 'utf8')
  // Before version 0.1.5 the plugin did not look for the default browser.
  const old = !first && existsSync(path.join(profile, 'Local State'))
  if (!old && !(first && existsSync(first))) first = preferred(process.platform, env)
  const found = [first, ...candidates(process.platform, env)].find((file) => file && existsSync(file))
  if (!found)
    throw Error(
      'Chrome, Edge or Brave was not found. Install one of them, or set KINETIC_CHROME to the browser file.',
    )
  return found
}

export const rememberBrowser = (profile, file) => writeFileSync(record(profile), file)
