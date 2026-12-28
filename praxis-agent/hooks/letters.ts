import { isWake, letterPrompt, wakePrompt, wakeRow } from '../notice.mjs'
import type { Register } from 'claude-code'

// Every letter reaches the model: nobody watches the desktop, so a toast delivers nothing (#8393). `wait: false`
// enters the running turn at its next step, or starts a turn when the session is idle. It interrupts nothing and
// leaves the person's draft alone.
const RETRY_MIN_MS = 5_000
const RETRY_MAX_MS = 300_000
const SUBMIT_TRIES = 5
// Not logged in on this machine: the person has to authorize once, so ask again soon and never slow down.
const NOT_LOGGED_IN = 2
// Also exit 0, and not a wake: another waiter already holds this session.
const ALREADY_WAITING = '本会话已有'

// #7958: a login that has just finished (hooks/login.ts) should be waited on at once, not after the retry this waiter is
// sleeping out. The nudge is module state, so the two hooks meet without either holding the other.
let nudge: (() => void) | null = null

// #9754: Claude Code keeps spare sessions running that nobody has opened. A spare that waits for letters takes them from
// the session at work and passes them on, so the person reads each letter twice. Waiting starts with the first words
// somebody else puts in this session.
let begin: (() => void) | null = null

function startWaiting(): void {
  const start = begin
  begin = null
  start?.()
}

/** Let a waiter that is sleeping out its retry go now, and start one where a person has just signed in. */
export function retryNow(): void {
  startWaiting()
  const wake = nudge
  nudge = null
  wake?.()
}

export const register: Register = on => {
  // Only the main conversation counts: a subagent's turn runs beside it.
  let busy = false
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) busy = true
    return next(e)
  })
  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) busy = false
    return next(e)
  })

  on('prompt.submit', ($, e, next) => {
    if (e.origin?.kind !== 'plugin') startWaiting()
    return next(e)
  })

  // The person sees one dim row for each letter; the model reads the whole wake, and ctrl+o still shows it.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    if (e.props.origin.kind !== 'plugin' || e.props.isExpanded || !isWake(e.props.text)) return next(e)
    const { Text } = $.ui.resolve(e)
    return h(Text, { dimColor: true, wrap: 'truncate-end' }, wakeRow(e.props.text))
  })

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (!e.isInteractive) return started

    begin = () => void (async () => {
      let retryMs = RETRY_MIN_MS
      for (;;) {
        let out = ''
        let err = ''
        let code: number | null = null
        try {
          // No agent is named here: the CLI takes it from this session's project directory, so two sessions in two
          // directories are two agents, and the plugin never guesses one.
          const waiter = $.process.spawn({
            argv: [`${$.plugin.root}/bin/praxis-agent`, 'events', 'wait', '--session', await $.session.id()],
            env: { PRAXIS_AGENT_CLAUDE_WAIT: 'frame' },
          })
          for await (const { stream, text } of waiter) {
            if (stream === 'stdout') out += text
            else err = (err + text).slice(-2000)
          }
          code = (await waiter.result).code
        } catch (error) {
          err = String(error)
        }

        let message = out
        try {
          const frame = JSON.parse(out)
          if (frame?.praxisWake === 1) {
            message = typeof frame.message === 'string' ? frame.message : ''
          }
        } catch { /* Older CLI releases return display text. */ }
        const notice = letterPrompt(message)
        if (code === 0 && notice !== '' && !notice.startsWith(ALREADY_WAITING)) {
          retryMs = RETRY_MIN_MS
          $.ui.status(undefined)
          // The CLI counts the letter as announced, so one that does not enter is tried again here, not dropped.
          for (let tries = 1; ; tries++) {
            let refused: string
            try {
              const entered = await $.prompt.submit({ text: wakePrompt(notice, busy), wait: false })
              if (entered.drop === undefined) break
              refused = entered.drop
            } catch (error) {
              refused = String(error)
            }
            if (tries === SUBMIT_TRIES) {
              $.ui.toast(`A Praxis letter did not reach the session: ${refused}`)
              break
            }
            await $.clock.sleep(RETRY_MIN_MS)
          }
          continue
        }

        $.ui.log(`letters: waiter ended, code ${code}: ${notice || err.trim()}`, { to: 'debug' })
        if (code === NOT_LOGGED_IN) $.ui.status('Praxis letters offline: run /praxis-agent:login, or see claude --debug')
        else if (code !== 0) $.ui.status('Praxis letters offline: see claude --debug')
        const wanted = retryMs
        let nudged = false
        await Promise.race([$.clock.sleep(wanted), new Promise<void>(resolve => { nudge = () => { nudged = true; resolve() } })])
        nudge = null
        // A login that just finished wakes this wait early: the next one starts at the shortest retry, not the old delay's.
        retryMs = nudged || code === NOT_LOGGED_IN ? RETRY_MIN_MS : Math.min(wanted * 2, RETRY_MAX_MS)
      }
    })().catch(() => {
      // The module was unloaded (reload, plugin turned off): every call on `$` rejects, and the wait ends with it.
    })

    // A resumed session, or this plugin reloaded in one at work, already holds somebody's words. When that cannot be
    // read, wait: a letter shown twice is better than one nobody gets.
    const isUsed = await (async () => $.session.messages())()
      .then(rows => rows.some(row => row.role === 'user' && row.text !== '' && !row.text.includes('【Praxis ')), () => true)
    if (isUsed) startWaiting()

    return started
  })
}