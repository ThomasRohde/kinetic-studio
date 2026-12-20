import { createContext, useContext, useSyncExternalStore } from 'react'
import type { Studio } from '../studio'
export const Editor = createContext<Studio | null>(null)
export function useStudio() {
  return useContext(Editor)!
}
export function usePlayback() {
  const { view } = useStudio()
  return useSyncExternalStore(view.subscribe, view.timeline)
}
export const short = (n: number, digits = 3) => Number(n.toFixed(digits))
export const humanize = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .replace(/^./, (c) => c.toUpperCase())
