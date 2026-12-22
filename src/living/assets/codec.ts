import { invalid } from '../../core/errors'

// Only these trusted, pinned dependency sources enter a module. No names,
// paths, strings or bytes from the imported document are used as code or URLs.
// Three ships both Emscripten factories as classic scripts without ESM exports.
// The JS adapters use the browser branch and cap heap growth at 128 MiB.
async function dependencies(kind: 'draco' | 'basis') {
  if (kind === 'draco') {
    const [factory, wasm] = await Promise.all([
      import('three/addons/libs/draco/gltf/draco_wasm_wrapper.js?raw'),
      import('three/addons/libs/draco/gltf/draco_decoder.wasm?url'),
    ])
    return { source: factory.default, symbol: 'DracoDecoderModule', wasm: wasm.default }
  }
  const [factory, wasm] = await Promise.all([
    import('three/addons/libs/basis/basis_transcoder.js?raw'),
    import('three/addons/libs/basis/basis_transcoder.wasm?url'),
  ])
  return { source: factory.default, symbol: 'BASIS', wasm: wasm.default }
}

export async function codec(kind: 'draco' | 'basis') {
  const name = kind === 'draco' ? 'Draco' : 'Basis Universal'
  const { source, symbol, wasm } = await dependencies(kind)
  if (!source.includes('2147483648'))
    invalid('Unsupported ' + name + ' decoder version. Recheck the heap limit.')
  const adapter =
    '/* Kinetic Studio adapts this Apache-2.0 wrapper for ESM, browser use and bounded heap growth. See living/DECODER-NOTICES.txt. */\nconst process=undefined;\n' +
    source.replaceAll('2147483648', '134217728') +
    '\nexport default ' +
    symbol
  const browser = typeof location !== 'undefined'
  const url = browser
    ? URL.createObjectURL(new Blob([adapter], { type: 'text/javascript' }))
    : 'data:text/javascript;charset=utf-8,' + encodeURIComponent(adapter)
  try {
    const response = await fetch(wasm, { mode: 'same-origin', credentials: 'omit', redirect: 'error' })
    if (!response.ok) throw Error()
    const wasmBinary = await response.arrayBuffer()
    if (wasmBinary.byteLength !== (kind === 'draco' ? 192420 : 527333)) throw Error()
    const factory = await import(/* @vite-ignore */ url)
    const decoder = await factory.default({ wasmBinary })
    if (kind === 'basis') decoder.initializeBasis()
    return decoder as Record<string, any>
  } catch {
    return invalid(
      'Unable to load the local ' +
        name +
        ' decoder. Check the Studio installation and WebAssembly support, or use uncompressed glTF.',
    )
  } finally {
    if (browser) URL.revokeObjectURL(url)
  }
}
