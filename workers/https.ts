// The local runner has no TLS, so a development build serves loopback addresses over http as they are.
// A deployed build exempts nothing: Cloudflare does not promise that a request's address never names localhost.
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

// No includeSubDomains or preload: the policy covers only the host that sent it.
const HSTS = "max-age=31536000";

// devBuild is Vite's import.meta.env.DEV: true under `react-router dev`, false in a `react-router build`.
// Only the request's address is read, never Host or X-Forwarded-*, which a client can set.
export async function httpsOnly(
  request: Request,
  serve: (request: Request) => Promise<Response>,
  devBuild: boolean,
): Promise<Response> {
  const url = new URL(request.url);
  if (devBuild && LOCAL.has(url.hostname)) return serve(request);
  if (url.protocol === "http:") {
    url.protocol = "https:";
    url.port = "";
    return Response.redirect(url.href, 301);
  }
  const response = await serve(request);
  const secured = new Response(response.body, response);
  secured.headers.set("Strict-Transport-Security", HSTS);
  return secured;
}
