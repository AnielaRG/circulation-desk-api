/**
 * The SQL condition for a free copy: it has no active loan. A loan is active
 * until it is returned, so an overdue loan still counts. `alias` is the alias
 * of the copies table in the query that uses the condition. The alias goes
 * into the SQL as it is, so it must be a constant in the code and never come
 * from a request.
 */
export function freeCopyCondition(alias: string): string {
  return `NOT EXISTS (
    SELECT 1 FROM loans
    WHERE loans.copy_id = ${alias}.id AND loans.returned_at IS NULL
  )`;
}
