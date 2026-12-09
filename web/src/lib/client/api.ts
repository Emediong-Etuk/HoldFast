"use client";
/** Browser-side fetch helpers. Errors from our API carry a plain-language message and a next step. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok && res.status !== 202) {
    const b = (body ?? {}) as { error?: string; message?: string; hint?: string };
    throw new ApiError(res.status, b.error ?? "http_" + res.status, b.message ?? `Request failed (${res.status}).`, b.hint);
  }
  return body as T;
}

export const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });
