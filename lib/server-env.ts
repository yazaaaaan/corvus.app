// Server-only secrets. Importing this from a client component fails the build.
// Tags: SEC-SECRETS
import 'server-only'
import { z } from 'zod'

const schema = z.object({
  APP_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  CRON_SECRET: z.string().min(32).optional(),
  NOTIFICATION_WEBHOOK_URL: z.url().startsWith('https://').optional(),
  NOTIFICATION_WEBHOOK_SECRET: z.string().min(16).optional(),
  // Web Push (VAPID). Generate once: npx web-push generate-vapid-keys
  VAPID_PUBLIC_KEY: z.string().min(40).optional(),
  VAPID_PRIVATE_KEY: z.string().min(20).optional(),
  VAPID_SUBJECT: z.string().regex(/^(mailto:|https:\/\/)/).optional(),
  // Email via Resend (https://resend.com). EMAIL_FROM must be on a verified domain.
  RESEND_API_KEY: z.string().startsWith('re_').optional(),
  EMAIL_FROM: z.string().min(3).optional(),
  // Calendly personal access token (Integrations → API & Webhooks). Read-only use.
  CALENDLY_TOKEN: z.string().min(20).optional(),
  // Google Gemini API key (aistudio.google.com → Get API key): one key for all three Scout models.
  GEMINI_API_KEY: z.string().min(20).optional(),
  ANTHROPIC_API_KEY: z.string().min(20).optional(),
  // Optional second key (another Google account/project, its own free quota) for Audit and Content, so they never use Scout's.
  GEMINI_OTHER_API_KEY: z.string().min(20).optional(),
  // Dodo Payments (merchant of record): API key, webhook signing secret, the two
  // subscription products, and which side to use (test until the account is live).
  DODO_API_KEY: z.string().min(20).optional(),
  DODO_WEBHOOK_SECRET: z.string().min(20).optional(),
  DODO_PRODUCT_STARTER: z.string().min(3).optional(),
  DODO_PRODUCT_AGENCY: z.string().min(3).optional(),
  DODO_MODE: z.enum(['test', 'live']).optional(), // anything but 'live' is test
})

// Trim whitespace/newlines and one pair of wrapping quotes — common copy-paste damage.
const blankToUndefined = (v: string | undefined) => {
  const s = (v ?? '').trim().replace(/^(['"])(.*)\1$/s, '$2').trim()
  return s !== '' ? s : undefined
}

let cached: z.infer<typeof schema> | undefined

export function serverEnv() {
  cached ??= schema.parse({
    APP_URL: process.env.APP_URL,
    // Netlify has it as SUPABASE_SERVICE_ROLE_KEY1
    SUPABASE_SERVICE_ROLE_KEY: blankToUndefined(process.env.SUPABASE_SERVICE_ROLE_KEY) ?? blankToUndefined(process.env.SUPABASE_SERVICE_ROLE_KEY1),
    CRON_SECRET: blankToUndefined(process.env.CRON_SECRET),
    NOTIFICATION_WEBHOOK_URL: blankToUndefined(process.env.NOTIFICATION_WEBHOOK_URL),
    NOTIFICATION_WEBHOOK_SECRET: blankToUndefined(process.env.NOTIFICATION_WEBHOOK_SECRET),
    VAPID_PUBLIC_KEY: blankToUndefined(process.env.VAPID_PUBLIC_KEY),
    VAPID_PRIVATE_KEY: blankToUndefined(process.env.VAPID_PRIVATE_KEY),
    VAPID_SUBJECT: blankToUndefined(process.env.VAPID_SUBJECT),
    RESEND_API_KEY: blankToUndefined(process.env.RESEND_API_KEY),
    EMAIL_FROM: blankToUndefined(process.env.EMAIL_FROM),
    CALENDLY_TOKEN: blankToUndefined(process.env.CALENDLY_TOKEN),
    GEMINI_API_KEY: blankToUndefined(process.env.GEMINI_API_KEY),
    ANTHROPIC_API_KEY: blankToUndefined(process.env.ANTHROPIC_API_KEY),
    GEMINI_OTHER_API_KEY: blankToUndefined(process.env.GEMINI_OTHER_API_KEY),
    DODO_API_KEY: blankToUndefined(process.env.DODO_API_KEY),
    DODO_WEBHOOK_SECRET: blankToUndefined(process.env.DODO_WEBHOOK_SECRET),
    DODO_PRODUCT_STARTER: blankToUndefined(process.env.DODO_PRODUCT_STARTER),
    DODO_PRODUCT_AGENCY: blankToUndefined(process.env.DODO_PRODUCT_AGENCY),
    DODO_MODE: blankToUndefined(process.env.DODO_MODE),
  })
  return cached
}

/**
 * The public address of the app, for redirects and links in emails. Never take
 * it from the request: behind AppSail the server sees itself as
 * http://0.0.0.0:9000, and a forged Host header must not steer sign-in links.
 */
export function appOrigin() {
  return new URL(serverEnv().APP_URL).origin
}
