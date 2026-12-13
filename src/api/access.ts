import { BACKEND } from '../constants/backend';

let token: string | null = null;
export function setApiToken(value: string | null): void { token = value; }

/** Never forward an account credential to a catalogue image, source CDN or local player. */
export function apiHeaders(url: string): Record<string, string> {
  try { if (token && BACKEND.baseUrl && new URL(url).origin === BACKEND.baseUrl) return { Authorization: token }; }
  catch { /* A local file never receives an account credential. */ }
  return {};
}
