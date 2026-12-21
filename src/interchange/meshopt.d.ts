// The pinned Three.js addon is a standalone WebAssembly build. It has no
// published declaration in @types/three. Only use the v1.1 subset below.
declare module 'three/addons/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    supported: boolean
    ready: Promise<void>
    getScale: (positions: Float32Array, stride: number) => number
    simplifyWithAttributes: (
      indices: Uint32Array,
      positions: Float32Array,
      positionStride: number,
      attributes: Float32Array,
      attributeStride: number,
      weights: number[],
      locks: Uint8Array | null,
      targetIndexCount: number,
      targetError: number,
      flags?: ('LockBorder' | 'Regularize')[],
    ) => [Uint32Array, number]
  }
}
