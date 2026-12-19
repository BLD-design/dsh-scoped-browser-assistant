import { AssistantError } from './errors.js'
import { cleanUnicode } from './unicode.js'

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function positiveInteger(value, fallback, name) {
  const result = value === undefined ? fallback : value
  if (!Number.isInteger(result) || result < 1) {
    throw new AssistantError('INVALID_ARGUMENT', `${name} 必须是正整数。`, { argument: name })
  }
  return result
}

export function splitGraphemes(text) {
  return Array.from(graphemeSegmenter.segment(text), part => part.segment)
}

/**
 * Stable character pagination after Unicode cleaning. One "char" is one
 * grapheme cluster, so an emoji/accented letter is never cut in half.
 */
export function paginateText(input, pageValue = 1, sizeValue = 4000) {
  const page = positiveInteger(pageValue, 1, 'page')
  const pageSize = positiveInteger(sizeValue, 4000, 'page_size')
  if (pageSize > 12000) {
    throw new AssistantError('INVALID_ARGUMENT', 'page_size 不能超过 12000 个字符。', { argument: 'page_size' })
  }
  const text = cleanUnicode(input)
  const units = splitGraphemes(text)
  const totalChars = units.length
  const totalPages = totalChars === 0 ? 0 : Math.ceil(totalChars / pageSize)
  if (totalPages === 0 ? page !== 1 : page > totalPages) {
    throw new AssistantError('PAGE_OUT_OF_RANGE', `页码超出范围；当前共 ${totalPages} 页。`, {
      requested_page: page,
      total_pages: totalPages,
    })
  }
  const start = (page - 1) * pageSize
  const pageUnits = units.slice(start, start + pageSize)
  const hasMore = page < totalPages
  return {
    text: pageUnits.join(''),
    page,
    page_size: pageSize,
    total_chars: totalChars,
    total_pages: totalPages,
    has_more: hasMore,
    ...(hasMore ? { next_page: page + 1 } : {}),
  }
}

export function paginateItems(items, pageValue = 1, sizeValue = 10) {
  const page = positiveInteger(pageValue, 1, 'page')
  const pageSize = positiveInteger(sizeValue, 10, 'page_size')
  if (pageSize > 50) {
    throw new AssistantError('INVALID_ARGUMENT', 'page_size 不能超过 50 条。', { argument: 'page_size' })
  }
  const all = Array.isArray(items) ? items : []
  const totalItems = all.length
  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize)
  if (totalPages === 0 ? page !== 1 : page > totalPages) {
    throw new AssistantError('PAGE_OUT_OF_RANGE', `页码超出范围；当前共 ${totalPages} 页。`, {
      requested_page: page,
      total_pages: totalPages,
    })
  }
  const start = (page - 1) * pageSize
  const hasMore = page < totalPages
  return {
    items: all.slice(start, start + pageSize),
    page,
    page_size: pageSize,
    total_items: totalItems,
    total_pages: totalPages,
    has_more: hasMore,
    ...(hasMore ? { next_page: page + 1 } : {}),
  }
}
