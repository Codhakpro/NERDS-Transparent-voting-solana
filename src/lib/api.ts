const configuredApiUrl = ((import.meta.env?.VITE_API_URL as string | undefined) || '').trim().replace(/\/+$/, '');
// A value like "my-api.onrender.com/api" (no https://) would be treated as a path on
// this website, so add the scheme when it is missing.
export const API_URL: string = !configuredApiUrl
  ? 'http://localhost:3001/api'
  : /^https?:\/\//i.test(configuredApiUrl) || configuredApiUrl.startsWith('/')
    ? configuredApiUrl
    : `https://${configuredApiUrl}`;

export type ElectionStatus = 'draft' | 'locking' | 'open' | 'closed';

export type Election = {
  id: string;
  name: string;
  candidates: string[];
  status: ElectionStatus;
  eligibleVoterCount: number;
  listLockedAt?: string;
  closedAt?: string;
  auditLog?: AuditEntry[];
};

/** A public on-chain record (SPL Memo) of an election milestone, written by the backend. */
export type AuditEntry = {
  event: 'election_created' | 'registration_closed' | 'voting_closed';
  at: string;
  status: 'pending' | 'confirmed' | 'failed';
  memo: string;
  signature?: string;
  explorerUrl?: string;
};

export type CandidateResult = { candidate: string; votes: string; explorerUrl: string };

export type ElectionResults = {
  election: Election;
  eligibleVoterCount: number;
  totalSupply: string;
  mintAddress?: string;
  mintExplorerUrl: string;
  results: CandidateResult[];
};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(route: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${route}`, init);
  } catch {
    throw new ApiError('We could not reach the voting service. Check your connection and try again.', 0);
  }
  let data: unknown = {};
  let parsed = true;
  try {
    data = await response.json();
  } catch {
    parsed = false;
  }
  // A 2xx answer that isn't JSON means VITE_API_URL points at something other than
  // the Verivote backend (for example the website itself, which answers every path
  // with index.html). Treat it as "service unreachable" instead of crashing the page.
  if (response.ok && !parsed && response.status !== 204) {
    throw new ApiError('We could not reach the voting service. Check your connection and try again.', 0);
  }
  if (!response.ok) {
    const message =
      typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
        ? data.error
        : `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }
  return data as T;
}

export function postJson(body: unknown, adminToken?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(adminToken ? { authorization: `Bearer ${adminToken.trim()}` } : {}),
    },
    body: JSON.stringify(body),
  };
}

export function adminPost(adminToken: string, body?: string, contentType = 'application/json'): RequestInit {
  return {
    method: 'POST',
    headers: {
      authorization: `Bearer ${adminToken.trim()}`,
      ...(body !== undefined ? { 'content-type': contentType } : {}),
    },
    body,
  };
}

export const formatDateTime = (value: string | Date) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

export const shorten = (id: string) => (id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-6)}` : id);

export const shortAddress = (url: string) => {
  const match = url.match(/\/(?:address|tx)\/([1-9A-HJ-NP-Za-km-z]+)/);
  const id = match?.[1] || url;
  return id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-6)}` : id;
};
