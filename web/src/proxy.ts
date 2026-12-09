import { NextResponse, type NextRequest } from "next/server";

/**
 * Per-request CSP nonce (Next 16 `proxy`). Scripts need the nonce; styles allow inline because Motion
 * animates via style attributes. connect-src lists exactly what the browser talks to: this origin,
 * the Aevum RPC (wallet reads) and WalletConnect.
 */
export function proxy(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const rpc = process.env.NEXT_PUBLIC_AEVUM_RPC_URL ?? "https://rpc-test.qday.info";
  const dev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    `connect-src 'self' ${new URL(rpc).origin} https://*.walletconnect.com wss://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.org https://explorer-api.walletconnect.com${dev ? " ws:" : ""}`,
    "frame-src 'self' https://verify.walletconnect.com https://verify.walletconnect.org",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export const config = {
  matcher: [{ source: "/((?!api|_next/static|_next/image|favicon.ico|media/).*)", missing: [{ type: "header", key: "next-router-prefetch" }] }],
};
