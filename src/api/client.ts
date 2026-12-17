let inMemoryBearerToken: string | null = null;
const SESSION_TOKEN_KEY = 'nova_session_token';

function readSessionToken(): string | null {
  try { return window.sessionStorage.getItem(SESSION_TOKEN_KEY); } catch { return null; }
}

inMemoryBearerToken = readSessionToken();

export function setAuthToken(token: string | null): void {
  inMemoryBearerToken = token;
  try {
    if (token) window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    else window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Keep the current page usable if browser storage is unavailable.
  }
}

export function getAuthToken(): string | null {
  return inMemoryBearerToken;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  if (inMemoryBearerToken) headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  const res = await fetch(`/api${path}`, { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text || `HTTP ${res.status}` }; }
  if (!res.ok) {
    const errMsg = typeof data === 'object' && data !== null && 'error' in data ? String((data as { error: unknown }).error) : `Request failed (${res.status})`;
    if (res.status === 401) setAuthToken(null);
    throw new Error(errMsg);
  }
  return data as T;
}

export async function downloadWithAuth(path: string, filename: string): Promise<void> {
  const headers = new Headers();
  if (inMemoryBearerToken) headers.set('Authorization', `Bearer ${inMemoryBearerToken}`);
  const res = await fetch(`/api${path}`, { headers });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
