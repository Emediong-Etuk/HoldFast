import "server-only";
/**
 * Route-handler plumbing: one config / DB / clients per process, uniform JSON errors with a plain-language
 * message and a next step, zod validation, salted-IP context.
 */
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import { ConfigError, HoldfastError, clientIp, clients, config, ipHash, log, openDb, type Clients, type Config, type DB } from "@holdfast/server";
import { RpcDegradedError } from "@holdfast/finality";

export interface Ctx {
  c: Config;
  cl: Clients;
  db: DB;
  ipHash: string;
}

export async function ctx(req: Request): Promise<Ctx> {
  const c = config();
  const db = openDb(c.DATA_DIR);
  const cl = await clients();
  return { c, cl, db, ipHash: ipHash(clientIp(req.headers, c.TRUSTED_IP_HEADER), c.WEBHOOK_SIGNING_SALT) };
}

const replacer = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export function json(data: unknown, init: ResponseInit = {}): NextResponse {
  return new NextResponse(JSON.stringify(data, replacer), {
    ...init,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...(init.headers ?? {}) },
  });
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof HoldfastError) return json(e.toJSON(), { status: e.status });
  if (e instanceof ZodError) {
    return json({ error: "invalid_request", message: "The request is malformed.", issues: e.issues.slice(0, 5).map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
  }
  if (e instanceof RpcDegradedError) return json({ error: "rpc_degraded", message: "The Aevum RPC is not answering reliably right now.", hint: "We show nothing rather than wrong data. Try again in a minute." }, { status: 503 });
  if (e instanceof ConfigError) {
    log.error({ err: e.message }, "config error");
    return json({ error: "not_configured", message: "This Holdfast server is not fully configured." }, { status: 503 });
  }
  log.error({ err: (e as Error)?.message }, "unhandled API error");
  return json({ error: "internal", message: "Something went wrong on our side.", hint: "Try again. If it keeps failing, check /api/health." }, { status: 500 });
}

export function handle<A extends unknown[]>(fn: (req: Request, ...a: A) => Promise<Response>) {
  return async (req: Request, ...a: A): Promise<Response> => {
    try {
      return await fn(req, ...a);
    } catch (e) {
      return errorResponse(e);
    }
  };
}

/** Parse a JSON body with a size cap and a zod schema. */
export async function body<T extends ZodType>(req: Request, schema: T, maxBytes = 16_384): Promise<import("zod").output<T>> {
  const text = await req.text();
  if (text.length > maxBytes) throw new HoldfastError("too_large", "Request body too large.", 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HoldfastError("invalid_json", "Request body is not JSON.", 400);
  }
  return schema.parse(raw);
}
