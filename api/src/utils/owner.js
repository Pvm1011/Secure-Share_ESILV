/**
 * TEMPORARY: login (axis 1) does not exist yet, so everything belongs
 * to "demo-user". When login is ready, req.user.id will be used instead.
 */
export function getOwnerId (req) {
  return req.user?.id ?? 'demo-user'
}
