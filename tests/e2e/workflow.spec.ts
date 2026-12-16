// End-to-end: PRD §17.2 required scenarios through the real UI, API and DB.
// Needs a local stack:  npm run db:start && npm run dev
// Env: APP_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Tags: AC-01 AC-02 AC-04 AC-05 AC-09 AC-10 AC-12 AC-13 AC-14
import { test, expect, type Page, type BrowserContext } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'

const APP = process.env.APP_URL ?? 'http://localhost:3000'
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
})
const run = Date.now().toString(36)
const founder = `founder-${run}@e2e.test`
const member = `member-${run}@e2e.test`

async function ensureUser(email: string, fullName: string) {
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: fullName } })
  if (error) throw error
  return data.user.id
}

async function signIn(page: Page, email: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (error) throw error
  await page.goto(`${APP}/auth/confirm?token_hash=${data.properties.hashed_token}&type=magiclink&next=/`)
}

test.describe.serial('daily workflow', () => {
  let orgId: string
  let memberId: string
  let founderCtx: BrowserContext
  let memberCtx: BrowserContext
  let taskUrl: string

  test.beforeAll(async ({ browser }) => {
    const founderId = await ensureUser(founder, 'Fay Founder')
    memberId = await ensureUser(member, 'Mo Member')
    const { data: org, error } = await admin.rpc('bootstrap_organization', { p_name: `E2E ${run}`, p_timezone: 'UTC', p_admin_user_id: founderId })
    if (error) throw error
    orgId = org.id
    await admin.from('memberships').insert({ organization_id: orgId, user_id: memberId, role: 'member' })
    founderCtx = await browser.newContext()
    memberCtx = await browser.newContext()
  })

  test('security headers are present', async ({ request }) => {
    const res = await request.get(`${APP}/login`)
    const h = res.headers()
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(h['content-security-policy']).toMatch(/script-src 'self' 'nonce-/)
    expect(h['x-frame-options']).toBe('DENY')
    expect(h['x-content-type-options']).toBe('nosniff')
    expect(h['x-powered-by']).toBeUndefined()
  })

  test('anonymous users are redirected / rejected', async ({ page, request }) => {
    await page.goto(`${APP}/dashboard`)
    await expect(page).toHaveURL(/\/login/)
    expect((await request.get(`${APP}/api/tasks`)).status()).toBe(401)
  })

  test('admin creates and assigns a task (AC-01, AC-02)', async () => {
    const page = await founderCtx.newPage()
    await signIn(page, founder)
    await page.goto(`${APP}/tasks/new`)
    await page.getByLabel('Title').fill('Write launch announcement')
    await page.getByLabel('Owner').selectOption({ label: 'Mo Member' })
    await page.getByRole('button', { name: 'Create task' }).click()
    await expect(page.getByRole('heading', { name: 'Write launch announcement' })).toBeVisible()
    await expect(page.getByText('Assigned', { exact: true }).first()).toBeVisible()
    taskUrl = page.url()
  })

  test('member submits; it is submitted, not approved (AC-04)', async () => {
    const page = await memberCtx.newPage()
    await signIn(page, member)
    await page.goto(`${APP}/my-work`)
    await page.getByRole('link', { name: 'Write launch announcement' }).first().click()
    await page.getByRole('button', { name: 'Start work' }).click()
    await page.getByRole('button', { name: 'Submit for review' }).click()
    await page.getByLabel('Deliverable link (https://)').fill('https://docs.example.com/launch')
    await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click()
    await expect(page.getByText('Submitted — awaiting review').first()).toBeVisible()
  })

  test('member cannot approve via the API (AC-12)', async () => {
    const page = await memberCtx.newPage()
    await page.goto(`${APP}/my-work`)
    const status = await page.evaluate(async (url) => {
      const id = url.split('/').pop()
      const r = await fetch(`/api/tasks/${id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      return r.status
    }, taskUrl)
    expect(status).toBe(403)
  })

  test('cross-site POST is rejected (CSRF)', async () => {
    const id = taskUrl.split('/').pop()
    const res = await memberCtx.request.post(`${APP}/api/tasks/${id}/start`, {
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      data: {},
    })
    expect(res.status()).toBe(403)
  })

  test('reviewer requests changes, member resubmits, admin approves (AC-05)', async () => {
    const fp = await founderCtx.newPage()
    await fp.goto(`${APP}/approvals`)
    await fp.getByRole('button', { name: 'Request changes' }).first().click()
    await fp.getByLabel('What needs to change?').fill('Add pricing section')
    await fp.getByRole('button', { name: 'Send back' }).click()

    const mp = await memberCtx.newPage()
    await mp.goto(taskUrl)
    await expect(mp.getByText('Add pricing section').first()).toBeVisible()
    await mp.getByRole('button', { name: 'Resume work' }).click()
    await mp.getByRole('button', { name: 'Submit for review' }).click()
    await mp.getByRole('dialog').getByRole('button', { name: 'Submit' }).click()

    await fp.goto(taskUrl)
    await fp.getByRole('button', { name: 'Approve' }).click()
    await fp.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
    await expect(fp.getByText(/Approved/).first()).toBeVisible()
  })

  test('closing the day freezes the snapshot (AC-09, AC-10)', async () => {
    const fp = await founderCtx.newPage()
    const today = new Date().toISOString().slice(0, 10)
    await fp.goto(`${APP}/reports/${today}`)
    await fp.getByRole('button', { name: 'Close day…' }).click()
    await fp.getByRole('button', { name: 'Close day', exact: true }).click()
    await expect(fp.getByText(/Closed snapshot v1/)).toBeVisible()
    await expect(fp.getByRole('region', { name: 'Approved' })).toContainText('Write launch announcement')
  })
})
