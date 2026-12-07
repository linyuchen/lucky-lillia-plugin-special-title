import { h } from '@luckylillia-dev/plugin-sdk'
import type { BanWordMatchMode } from './config.js'

const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g
const INVISIBLE_AND_CONTROL = /[\u0000-\u001f\u007f]|\p{Cf}/gu

export function sanitizeTitle(input: string): string {
  return input.replace(CONTROL_CHARS, '').trim()
}

export function extractPlainText(markup: string): string {
  const text = h.parse(markup)
    .filter(element => element.type === 'text')
    .map(element => String(element.attrs.content ?? ''))
    .join('')
  return sanitizeTitle(text)
}

/** Normalizes case, full-width/compatibility forms, and strips invisible/control characters. */
export function normalizeForMatch(input: string): string {
  return input.normalize('NFKC').toLowerCase().replace(INVISIBLE_AND_CONTROL, '')
}

/**
 * Checks whether `title` hits any configured ban word.
 * - `chars`: blocks when every non-whitespace character of a ban word appears anywhere in `title`
 *   (matching SpecialTitleBot's anti-bypass behavior, plus NFKC/case/invisible-char normalization).
 * - `substring`: blocks when `title` contains the normalized ban word contiguously.
 */
export function matchBanWord(
  title: string,
  banWords: readonly string[],
  mode: BanWordMatchMode = 'chars',
): string | undefined {
  if (!title || !banWords.length) return undefined
  const normalizedTitle = normalizeForMatch(title)
  if (!normalizedTitle) return undefined

  if (mode === 'chars') {
    const titleChars = new Set([...normalizedTitle])
    for (const rawWord of banWords) {
      const word = normalizeForMatch(rawWord).replace(/\s+/g, '')
      if (!word) continue
      if ([...word].every(ch => titleChars.has(ch))) return rawWord
    }
    return undefined
  }

  for (const rawWord of banWords) {
    const word = normalizeForMatch(rawWord).trim()
    if (!word) continue
    if (normalizedTitle.includes(word)) return rawWord
  }
  return undefined
}

export function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

/** Renders a reply template with safe plain-text substitution; `{at}` becomes a real mention element. */
export function renderReply(template: string, userId: string, vars: Record<string, string | number>): h[] {
  const text = template.trim()
  if (!text) return []
  const nodes: h[] = []
  text.split('{at}').forEach((chunk, index) => {
    if (index > 0) nodes.push(h('at', { id: userId }))
    if (chunk) {
      nodes.push(h.text(chunk.replace(/\{(\w+)\}/g, (all, key: string) => key in vars ? String(vars[key]) : all)))
    }
  })
  return nodes
}
