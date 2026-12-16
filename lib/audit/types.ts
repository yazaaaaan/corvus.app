// Audit types shared by server and browser (kept free of the prompts and word lists).  Tags: AUDIT
export type AuditKind = 'profile' | 'posts'
export type Whose = 'own' | 'prospect'
export const WHOSE_LABEL: Record<Whose, string> = { own: 'Our team', prospect: 'Prospect / client' }
export const MAX_AUDIT_INPUT = 30_000
