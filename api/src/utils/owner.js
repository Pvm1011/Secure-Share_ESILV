/**
 * Returns the id of the logged-in user (axis 1).
 * req.user is set by the authenticate middleware (src/auth/session.js) from the JWT.
 * If it is missing, the request is refused (401): no file, folder or link
 * can ever be read or changed without a known owner.
 */
export function getOwnerId (req) {
  if (!req.user?.id) {
    const err = new Error('Please sign in again.')
    err.status = 401
    throw err
  }
  return req.user.id
}
