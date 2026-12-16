import { NextRequest, NextResponse } from "next/server";
import { deskSelection } from "./lib/desk";
import archive from "./lib/research-archive.json";

const archivedPaths = new Set(archive.map(entry => entry.url));

// A notFound() thrown while streaming a dynamic page can leave only a
// JavaScript recovery shell. Route invalid entries through the HTML 404.
function publicationResponse(url: URL, headers: Headers) {
  const { pathname, searchParams } = url;
  const missing = () => NextResponse.rewrite(new URL("/404", url), { status: 404, request: { headers } });
  if (pathname === "/research-desk") {
    const args: Record<string, string | string[]> = {};
    for (const key of ["report", "section", "symbol"]) {
      const values = searchParams.getAll(key);
      if (values.length) args[key] = values.length === 1 ? values[0] : values;
    }
    const selection = deskSelection(args);
    if (!selection) return missing();
    // Old Desk bookmarks should have the same search and return path as Archive.
    if (selection.view === "archive") {
      const target = new URL("/research", url);
      const query = searchParams.get("q");
      if (query) target.searchParams.set("q", query);
      return NextResponse.redirect(target, 308);
    }
  } else if (/^\/research\/[^/.]+$/.test(pathname)) {
    try {
      if (!archivedPaths.has(decodeURIComponent(pathname))) return missing();
    } catch { return missing(); }
  }
  return NextResponse.next({ request: { headers } });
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
  const response = publicationResponse(new URL(request.url), headers);
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: "/((?!api(?:/|$)|widgets(?:/|$)|share/|_next/|consensus/|reports/|media/|favicon.ico|robots.txt|sitemap.xml).*)",
};
