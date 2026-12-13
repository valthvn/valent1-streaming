import { apiHeaders } from './access';

export class HttpError extends Error {
  constructor(public readonly status: number, public readonly path: string) {
    super(`HTTP ${status} sur ${path}`);
    this.name = 'HttpError';
  }
}

/** Le délai couvre aussi la lecture du corps, pas seulement les en-têtes. */
export async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 10000): Promise<T> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (init.signal?.aborted) controller.abort();
  init.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(onAbort, timeoutMs);
  try {
    const headers = new Headers(apiHeaders(url));
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    const response = await fetch(url, { ...init, headers, signal: controller.signal });
    if (!response.ok) throw new HttpError(response.status, new URL(url).pathname);
    return response.status === 204 ? undefined as T : await response.json() as T;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', onAbort);
  }
}
