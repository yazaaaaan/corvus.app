// Runs supabase/tests/live_rls_check.sql against the linked project and prints
// the results. The SQL always rolls back, so no data is left in production.
// Requires a logged-in, linked Supabase CLI.  Tags: AC-12 SEC-RLS
import { execFileSync } from 'node:child_process'

let out = ''
try {
  out = execFileSync('npx', ['supabase', 'db', 'query', '--linked', '-f', 'supabase/tests/live_rls_check.sql'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32',
  })
} catch (e) {
  out = `${e.stdout ?? ''}${e.stderr ?? ''}`
}
const m = /LIVECHECK_RESULTS (\[.*\])/s.exec(out)
if (!m) {
  console.error('Could not read results. Raw output:\n' + out.slice(0, 2000))
  process.exit(2)
}
let text = m[1]
while (text.includes('\\"')) text = text.replace(/\\\\"/g, '\\"').replace(/\\"/g, '"')
const results = JSON.parse(text.slice(0, text.lastIndexOf(']') + 1))
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.check}${r.saw !== undefined ? ` (saw ${r.saw})` : ''}`)
const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} database checks passed at ${new Date().toISOString()} (all changes rolled back)`)
process.exit(failed ? 1 : 0)
