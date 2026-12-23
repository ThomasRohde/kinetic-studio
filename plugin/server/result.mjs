// SPDX-License-Identifier: GPL-3.0-or-later
const text = (value) => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) })

/** Studio returns plain JSON, or MCP content blocks for pictures and sound. */
export function toolResult(value) {
  const failed = value?.ok === false
  if (!Array.isArray(value?.content)) return { content: [text(value ?? null)], isError: failed }
  const { content, ...rest } = value
  return { content: [...(Object.keys(rest).length ? [text(rest)] : []), ...content], isError: failed }
}
