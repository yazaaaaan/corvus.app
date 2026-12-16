// One-time bootstrap: create the first organization and its founder/admin.
// Runs locally with the service-role key (never shipped to the browser).
//
//   npm run bootstrap -- "Acme Inc" "Asia/Kolkata" founder@acme.com
//
// Tags: FR-002 SEC-SECRETS (PRD §18 Deployment)
import { createClient } from '@supabase/supabase-js'

const [name, timezone, email] = process.argv.slice(2)
if (!name || !timezone || !email) {
  console.error('Usage: npm run bootstrap -- "<Org name>" "<IANA timezone>" <admin email>')
  process.exit(1)
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
const appUrl = process.env.APP_URL
if (!url || !key || !appUrl) {
  console.error('NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and APP_URL must be set (.env.local).')
  process.exit(1)
}

const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const normalized = email.trim().toLowerCase()

// Find or invite the founder account.
let userId
for (let page = 1; !userId; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
  if (error) throw error
  userId = data.users.find((u) => u.email?.toLowerCase() === normalized)?.id
  if (data.users.length < 1000) break
}
if (!userId) {
  const { data, error } = await admin.auth.admin.inviteUserByEmail(normalized, { redirectTo: `${appUrl}/auth/callback?next=/` })
  if (error) throw error
  userId = data.user.id
  console.log(`Invitation email sent to ${normalized}.`)
}

const { data: org, error } = await admin.rpc('bootstrap_organization', { p_name: name, p_timezone: timezone, p_admin_user_id: userId })
if (error) {
  console.error(`Bootstrap failed: ${error.message}`)
  process.exit(1)
}
console.log(`Created organization "${org.name}" (${org.id}) with ${normalized} as admin.`)
