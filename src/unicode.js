/**
 * Text cleaning for untrusted page content. The function is intentionally
 * conservative: it removes invisible/control characters, folds compatibility
 * spacing and line separators, then applies canonical NFC normalization.
 * Meaningful emoji joiners, combining marks and symbols are preserved.
 */
const LINE_SEPARATORS = /[\r\n\u0085\u2028\u2029]/g
const SPACING = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\t]/g
// C0/C1 controls (except converted line separators), soft hyphen, bidi
// controls, invisible operators, word joiner, BOM and other format marks.
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f\u00ad\u034f\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g

export function cleanUnicode(input) {
  if (input === null || input === undefined) return ''
  let text = String(input)
  text = text.replace(LINE_SEPARATORS, '\n')
  text = text.replace(SPACING, ' ')
  text = text.replace(INVISIBLE, '')
  text = text.normalize('NFC')
  const lines = text.split('\n').map(line => line.replace(/ +/g, ' ').trim())
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function truncateText(text, maxLength = 200) {
  const chars = Array.from(cleanUnicode(text))
  if (chars.length <= maxLength) return chars.join('')
  return chars.slice(0, Math.max(0, maxLength - 1)).join('') + '…'
}

export function collapseInline(text) {
  return cleanUnicode(text).replace(/\s*\n+\s*/g, ' ').replace(/ +/g, ' ').trim()
}
