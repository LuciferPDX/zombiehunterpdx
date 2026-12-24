/**
 * Cloudflare Worker entry file for Zombie Hunter PDX (PDX ByteWorks).
 *
 * Ad-readiness routes:
 * - /ads.txt  -> 200 OK text/plain; charset=utf-8 (placeholder comments until custom domain approval)
 * - /privacy  -> 200 OK text/html; charset=utf-8 (serves privacy.html from static assets)
 *
 * All other requests fall through to Workers Static Assets (env.ASSETS).
 */

const ADS_TXT_BODY = [
  "# Zombie Hunter PDX — PDX ByteWorks ads.txt placeholder",
  "# No authorized sellers are active yet while running on *.workers.dev.",
  "# Once approved on a custom domain, replace this comment with your seller line, e.g.:",
  "# google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0",
  "",
].join("\n");

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "GET" || request.method === "HEAD") {
      if (pathname === "/ads.txt") {
        const headers = new Headers({
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        });
        return new Response(request.method === "HEAD" ? null : ADS_TXT_BODY, {
          status: 200,
          headers,
        });
      }

      if (pathname === "/privacy" || pathname === "/privacy/") {
        const assetUrl = new URL("/privacy.html", url.origin);
        const assetRequest = new Request(assetUrl.toString(), {
          method: request.method,
          headers: request.headers,
        });
        const assetResponse = await env.ASSETS.fetch(assetRequest);
        const headers = new Headers(assetResponse.headers);
        headers.set("Content-Type", "text/html; charset=utf-8");
        headers.set("X-Content-Type-Options", "nosniff");
        return new Response(assetResponse.body, {
          status: assetResponse.status,
          statusText: assetResponse.statusText,
          headers,
        });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
