// Path-parameter validation (reject before touching the database).  Tags: SEC-INPUT
import { ApiError } from '@/lib/api/errors'
import { isoDate, uuid } from '@/lib/validation/schemas'

export function requireUuid(value: string | undefined): string {
  if (!value || !uuid.safeParse(value).success) throw new ApiError(404, 'not_found', 'Not found.')
  return value
}

export function requireDate(value: string | undefined): string {
  if (!value || !isoDate.safeParse(value).success) throw new ApiError(422, 'validation', 'Invalid date.')
  return value
}
