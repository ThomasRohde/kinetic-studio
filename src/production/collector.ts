import type { Studio } from '../studio'
import { importProject } from '../assets/package'
import { digest, type Scope } from './transfer'

// This entry is compiled out of the public app. The isolated local host supplies
// these two resources only inside the fresh browser context it controls.
export async function collectInput(studio: Studio) {
  const get = async (name: string) => {
    const response = await fetch('./_collector/' + name, {
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
    })
    if (!response.ok) throw Error('Missing local collector ' + name)
    return response
  }
  const { scope, sha256 } = (await (await get('grant')).json()) as { scope: Scope | null; sha256: string }
  const input = await (await get('input')).blob()
  if ((await digest(input)) !== sha256) throw Error('Input changed. Check the authorized file.')
  const project = await importProject(input, studio.assets)
  // The runner supplies a disposable browser context per input. Preserve the
  // approved stamp so independent rebuilds stay traceable to that document.
  await studio.open(project)
  if (scope) studio.production.transfer.authorize(scope)
}
