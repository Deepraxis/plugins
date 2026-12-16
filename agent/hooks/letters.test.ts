import { expect, mock, test } from 'claude-code/testing'

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const LETTER = '你有 1 封新信：许桥：你好（ltr_1）。用 praxis_assume_inbox（action "read"）读取并处理，处理完再在后台运行 praxis-agent events wait。\n'

type Run = { out?: string; code: number }

/** Stands for the CLI: each wait answers the next run, and a wait past the last one never ends. */
function world(on: any, runs: Run[]) {
  const clock = mock.clock(on)
  const prompts: string[] = []
  const spawned: { argv: readonly string[]; env?: Record<string, string> }[] = []
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('process.spawn', async function* (_: unknown, e: any) {
    spawned.push({ argv: e.argv, ...(e.env === undefined ? {} : { env: e.env }) })
    const run = runs.shift()
    if (run === undefined) {
      await clock.sleep(1e12)
      return { value: { code: 0, signal: null } }
    }
    if (run.out) yield { stream: 'stdout', text: run.out }
    return { value: { code: run.code, signal: null } }
  })
  on('prompt.submit', (_: unknown, e: { text: string }) => {
    prompts.push(e.text)
    return { text: e.text }
  })
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  return { clock, prompts, spawned }
}

test('a letter starts one turn and the wait starts again', async ($, on) => {
  const { clock, prompts, spawned } = world(on, [{ out: LETTER, code: 0 }])
  await $.session.start(START)
  await clock.settle()
  expect(prompts.length).toBe(1)
  expect(prompts[0]).toContain('ltr_1')
  expect(prompts[0]).not.toContain('处理完再在后台运行')
  expect(prompts[0]).toContain('praxis_assume_inbox')
  expect(spawned.length).toBe(2)
  expect(spawned[0]!.argv.slice(1)).toEqual(['events', 'wait', '--session', 'sess-1'])
  expect(spawned[0]!.argv[0]).toMatch(/\/bin\/praxis-agent$/)
  // The agent comes from the session's project directory, never from the plugin's configuration.
  expect(spawned[0]!.env).toBeUndefined()
})

test('another waiter holding the session is not a letter', async ($, on) => {
  const { clock, prompts, spawned } = world(on, [{ out: '本会话已有 praxis-agent events wait 在后台等待（pid 1），不用再启动。\n', code: 0 }])
  await $.session.start(START)
  await clock.settle()
  expect(prompts).toEqual([])
  expect(spawned.length).toBe(1)
  await clock.advance(5_000)
  expect(spawned.length).toBe(2)
})

test('not logged in is asked again in 5 seconds, not in a loop that slows down', async ($, on) => {
  const { clock, prompts, spawned } = world(on, [{ code: 2 }, { code: 2 }, { code: 2 }])
  await $.session.start(START)
  await clock.settle()
  expect(spawned.length).toBe(1)
  await clock.advance(5_000)
  expect(spawned.length).toBe(2)
  await clock.advance(5_000)
  expect(spawned.length).toBe(3)
  await clock.advance(5_000)
  expect(spawned.length).toBe(4)
  expect(prompts).toEqual([])
})

test('a refused wait is retried later, not in a loop', async ($, on) => {
  const { clock, prompts, spawned } = world(on, [{ code: 1 }, { code: 1 }])
  await $.session.start(START)
  await clock.settle()
  expect(spawned.length).toBe(1)
  await clock.advance(5_000)
  expect(spawned.length).toBe(2)
  await clock.advance(5_000)
  expect(spawned.length).toBe(2)
  await clock.advance(5_000)
  expect(spawned.length).toBe(3)
  expect(prompts).toEqual([])
})

test('a headless run does not wait for letters', async ($, on) => {
  const { clock, spawned } = world(on, [{ out: LETTER, code: 0 }])
  await $.session.start({ ...START, surface: null, isInteractive: false })
  await clock.settle()
  expect(spawned).toEqual([])
})