// Describe which kind of Supabase key is configured WITHOUT revealing it
// (prefix family or the JWT "role" claim only). Used for admin diagnostics.
// Tags: SEC-SECRETS
export function describeSupabaseKey(key: string | undefined): string {
  if (!key) return 'missing'
  if (key.startsWith('sb_secret_')) return 'secret key (sb_secret_…)'
  if (key.startsWith('sb_publishable_')) return 'PUBLISHABLE key — this is the public key, not the secret one'
  const parts = key.split('.')
  if (parts.length === 3) {
    try {
      const role = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')).role
      if (role === 'service_role') return 'service_role key'
      if (role === 'anon') return 'ANON key — this is the public key, not the service_role one'
      return 'JWT with an unexpected role'
    } catch {
      return 'damaged JWT (incomplete or extra characters)'
    }
  }
  return `unrecognized value (${key.length} characters) — likely a partial or wrong paste`
}
