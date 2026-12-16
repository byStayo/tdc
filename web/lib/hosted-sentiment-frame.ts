import { createHash } from "node:crypto";
import { hostedSources, parseHostedView, sentimentSandbox } from "./hosted-sentiment.ts";

const script = "https://adanos.com/embed/adanos-widgets.js";
const resize = `(()=>{
  const widget = document.querySelector('adanos-stock-sentiment,adanos-retail-gauge');
  if (!widget || window.parent === window) return;
  customElements.whenDefined(widget.localName).then(() => {
    let previous = 0;
    new ResizeObserver(() => {
      const height = Math.ceil(document.body.getBoundingClientRect().height);
      if (height >= 100 && height !== previous) {
        previous = height;
        window.parent.postMessage({type:'tdc-hosted-size',version:1,height}, '*');
      }
    }).observe(document.body);
  });
})();`;
const hash = createHash("sha256").update(resize).digest("base64");
const csp = [
  `sandbox ${sentimentSandbox}`, "default-src 'none'",
  `script-src 'sha256-${hash}' ${script}`, "style-src 'unsafe-inline'",
  "connect-src https://adanos.com", "img-src data: https://adanos.com",
  "frame-ancestors 'self'", "base-uri 'none'", "form-action 'none'",
].join("; ");

// The provider's published web component renders in the visitor's browser.
// The application never requests the API, copies results or reads the component.
export function sentimentResponse(search: string) {
  const view = parseHostedView(search);
  if (!view) return new Response("Invalid sentiment selection", { status: 400, headers: { "Cache-Control": "no-store" } });
  const { channel, theme, fund } = view;
  const provider = hostedSources[channel];
  const dark = theme === "dark";
  const attrs = dark ? ' theme="dark"' : "";
  const source = channel === "reddit" ? "" : ` source="${channel}"`;
  const widget = channel === "market"
    ? `<adanos-retail-gauge${attrs}></adanos-retail-gauge>`
    : `<adanos-stock-sentiment${attrs}${source} ticker="${fund}" show-explanation="false" show-logos="false"></adanos-stock-sentiment>`;
  return new Response(`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${fund} · ${provider.label} · Adanos</title>
<style>html,body{margin:0;padding:0;font:13px system-ui,sans-serif;color-scheme:${theme}}body{display:flow-root;color:${dark ? "#becac9" : "#354947"}}a{display:flex;align-items:center;justify-content:flex-end;min-height:44px;color:inherit;text-underline-offset:3px}a:focus-visible{outline-offset:-3px}</style>
</head><body><script defer src="${script}"></script>${widget}
<a href="${provider.url}" target="_blank" rel="noopener noreferrer">by Adanos</a>
<script>${resize}</script></body></html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": csp,
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    }
  });
}
