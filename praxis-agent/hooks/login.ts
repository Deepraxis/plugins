import type { Register } from 'claude-code'

import { retryNow } from './letters.ts'

// `/praxis-agent:login` asks the plugin's own MCP server to log in: it is already running, so the code is one request away,
// and the same server serves the agent's tools the moment the person approves. The server opens the page (the CLI's
// `mcp-login.ts`). The model is never in the loop: the command file holds the name and this hook makes the calls.
const SERVER = 'plugin:praxis-agent:praxis'
const TOOL = 'praxis_login'
/** A command a plugin ships as a file runs under the plugin's name: `login.md` is `/praxis-agent:login`. */
const COMMAND = 'praxis-agent:login'
const READ_MEMORY = 'Read your memory with the praxis_assume_memory tool first, and answer in one sentence, in the language of the person.'

export const register: Register = on => {
  on('command.run', { command: COMMAND }, async ($, e) => {
    const call = async (args: Record<string, unknown>): Promise<string> => {
      const { content } = await $.mcp.call(SERVER, TOOL, args)
      // The blocks after the first are the agent's memory, and a turn shown to the person is no place for it.
      return content[0]?.text ?? ''
    }
    const first = await call(loginArguments(e.args)).catch(error => `Status: failed\n${String(error)}`)
    const done = (said: string) => {
      $.ui.status(undefined)
      retryNow()
      // The one turn a login costs: without it the screen says nothing after the approval.
      void $.prompt.submit({ text: `${said}\n${READ_MEMORY}` }).catch(() => undefined)
    }
    // Already logged in: the turn waits until this command has answered, because none can start inside it.
    if (statusOf(first) === 'done') void $.clock.sleep(200).then(() => done(first)).catch(() => undefined)
    if (statusOf(first) !== 'waiting') return { text: withoutStatus(first) }

    const code = /^Enter code: .*$/m.exec(first)?.[0]
    if (code !== undefined) $.ui.status(code)
    // The approval takes a person minutes and a hook is cut off long before that, so it is waited for beside the session.
    void (async () => {
      let said = first
      while (statusOf(said) === 'waiting') said = await call({})
      if (statusOf(said) === 'done') return done(said)
      throw new Error(withoutStatus(said))
    })().catch(error => {
      $.ui.status(undefined)
      $.ui.toast(`Praxis login did not finish: ${error instanceof Error ? error.message : String(error)}`)
    })
    return { text: `${first.split('\n').filter(line => /^(Open |Enter code)/.test(line)).join('\n')}\n\nThe page is open in your browser: enter the code, choose the agent and approve. This session continues by itself.` }
  })
}

/** `/praxis-agent:login 7K2M9XQT` names an agent; naming one here also says this folder is to be that agent's. */
export function loginArguments(typed: string): Record<string, unknown> {
  const words = typed.split(/\s+/).filter(word => word !== '')
  const agent = words.find(word => !word.startsWith('-'))
  return { ...(agent === undefined ? {} : { agent, rebind: true }), ...(words.includes('--relogin') ? { relogin: true } : {}) }
}

/** The tool's first line says how far the login is; anything else is a server that did not run it. */
export function statusOf(said: string): 'waiting' | 'done' | 'failed' {
  const found = /^Status: (waiting|done)/.exec(said)?.[1]
  return found === 'waiting' || found === 'done' ? found : 'failed'
}

const withoutStatus = (said: string) => said.replace(/^Status: .*\n?/, '')
