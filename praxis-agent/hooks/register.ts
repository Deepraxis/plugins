import type { Register } from 'claude-code'

import { register as letters } from './letters.ts'
import { register as login } from './login.ts'

// `hooks.json` lists one module, and this is it: it puts the plugin's two hooks in place, the letter waiter and the login
// command. One module per event would be two entries in that list, and the list takes one (Claude Code 2.1.347).
export const register: Register = (on, options) => {
  letters(on, options)
  login(on, options)
}
