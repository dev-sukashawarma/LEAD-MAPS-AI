/**
 * People on WhatsApp send a few short messages instead of one long block. A reply is split
 * on its blank lines into at most `max` bubbles; anything beyond that stays in the last one.
 */
export function splitIntoBubbles(text: string, max = 3): string[] {
  const parts = text
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length <= max) return parts
  return [...parts.slice(0, max - 1), parts.slice(max - 1).join('\n\n')]
}

/** How long a person would take to type this bubble: about 35 ms a character, 1.2 to 6 seconds. */
export function typingDelayMs(text: string): number {
  return Math.min(6000, Math.max(1200, 800 + text.length * 35))
}
