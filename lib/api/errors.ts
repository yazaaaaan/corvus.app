// Maps database/auth errors to clear, non-leaky HTTP responses (PRD §12).
// Tags: SEC-ERRORS AC-12
export type ApiErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'validation'
  | 'rate_limited'
  | 'bad_request'
  | 'server_error'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ApiErrorCode,
    message: string,
    public details?: unknown,
  ) {
    super(message)
  }
}

const PG_MAP: Record<string, [number, ApiErrorCode]> = {
  OT401: [401, 'unauthenticated'],
  OT403: [403, 'forbidden'],
  OT404: [404, 'not_found'],
  OT409: [409, 'conflict'],
  OT422: [422, 'validation'],
  '42501': [403, 'forbidden'], // insufficient_privilege (RLS / grants)
  '23505': [409, 'conflict'], // unique_violation
  '23503': [422, 'validation'], // foreign_key_violation
  '23514': [422, 'validation'], // check_violation
  '22P02': [422, 'validation'], // invalid_text_representation (bad uuid/enum)
  '22007': [422, 'validation'], // invalid datetime format
  '22008': [422, 'validation'], // datetime out of range
  PGRST116: [404, 'not_found'],
}

const DEFAULT_MESSAGES: Record<ApiErrorCode, string> = {
  unauthenticated: 'Sign in required.',
  forbidden: 'You do not have permission to do that.',
  not_found: 'Not found.',
  conflict: 'This conflicts with the current state. Reload and try again.',
  validation: 'Some input is invalid.',
  rate_limited: 'Too many requests. Slow down and try again shortly.',
  bad_request: 'Bad request.',
  server_error: 'Something went wrong. Please try again.',
}

/** Our own OT* messages are written for end users; anything else is replaced with a generic message. */
export function fromDbError(err: { code?: string; message?: string } | null | undefined): ApiError {
  const code = err?.code ?? ''
  const mapped = PG_MAP[code]
  if (!mapped) return new ApiError(500, 'server_error', DEFAULT_MESSAGES.server_error)
  const [status, apiCode] = mapped
  const message = code.startsWith('OT') && err?.message ? err.message : DEFAULT_MESSAGES[apiCode]
  return new ApiError(status, apiCode, message)
}
