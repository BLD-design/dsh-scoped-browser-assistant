import { BrowserController } from './src/controller.js'
import { createTools } from './src/tools.js'

export const name = 'scoped-browser-assistant'
export const inject = ['tools', 'approval', 'userQuestions', 'attachments', 'sessions', 'workingDirectory']

export function apply(ctx, config = {}) {
  const controller = new BrowserController({
    config,
    defaultWriteRoot: ctx.workingDirectory?.defaultDirectory || '',
    resolveSessionWriteRoot: agentId => {
      try {
        const session = ctx.sessions.get(agentId)
        return session ? ctx.workingDirectory.get(session) : ''
      } catch {
        return ''
      }
    },
    requestApproval: request => ctx.approval.request(request),
    askUser: request => ctx.userQuestions.ask(request),
  })

  ctx.effect(() => () => {
    void controller.dispose()
  })

  for (const tool of createTools(controller, {
    saveImage: input => ctx.attachments.saveImage(input),
  })) {
    ctx.tools.register(tool)
  }
}
