export class AssistantError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'AssistantError'
    this.code = code
    this.details = details
  }
}

export function assistantError(code, message, details = {}) {
  return new AssistantError(code, message, details)
}

export function publicError(error) {
  if (error instanceof AssistantError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...error.details,
      },
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: '浏览器助手内部错误；该操作没有被当作成功执行。',
      detail: message.slice(0, 500),
    },
  }
}
