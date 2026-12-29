// The same status can require different actions for a signed URL and an API request.
export function failureKind(status) {
  if (status === 401) return 'auth';
  if (status === 403 || status === 410) return 'expired-or-denied';
  if (status === 404) return 'missing';
  if (status === 429) return 'rate-limit';
  if (status >= 500 && status < 600) return 'server';
  return 'other';
}

export function retryDelay(attempt, retryAfter) {
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  const date = retryAfter && Date.parse(retryAfter);
  return date > Date.now() ? date - Date.now() : 300 * (attempt + 1);
}
