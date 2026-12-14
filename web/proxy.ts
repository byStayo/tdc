import { NextRequest, NextResponse } from "next/server";
import { deskSelection } from "./lib/desk";
import archive from "./lib/research-archive.json";

const archivedPaths = new Set(archive.map(entry => entry.url));

// A notFound() thrown while streaming a dynamic page can leave only a
// JavaScript recovery shell. Route invalid entries through the HTML 404.
function missingPublication({ pathname, searchParams }: URL) {
  if (pathname === "/research-desk") {
    const args: Record<string, string | string[]> = {};
    for (const key of ["report", "section", "symbol"]) {
      const values = searchParams.getAll(key);
      if (values.length) args[key] = values.length === 1 ? values[0] : values;
    }
    return !deskSelection(args);
  }
  if (!/^\/research\/[^/.]+$/.test(pathname)) return false;
  try { return !archivedPaths.has(decodeURIComponent(pathname)); }
  catch { return true; }
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'", // Existing charts use inline size/color styles.
    "img-src 'self' https: data: blob:", "font-src 'self'", "connect-src 'self'",
    "frame-src 'self' https://www.tradingview-widget.com", "object-src 'none'", "base-uri 'self'",
    "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  const response = missingPublication(new URL(request.url))
    ? NextResponse.rewrite(new URL("/404", request.url), { status: 404, request: { headers } })
    : NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: "/((?!api(?:/|$)|widgets(?:/|$)|share/|_next/|consensus/|reports/|media/|favicon.ico|robots.txt|sitemap.xml).*)",
};
