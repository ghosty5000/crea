// Cloudflare hands a Worker only requests for the hostnames routed to it, and the request's address
// carries the scheme the visitor used. So a loopback hostname in the address can only be the local
// runner on this laptop, which has no TLS. Host and X-Forwarded-* headers are not read: a client can set them.
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

// No includeSubDomains or preload: the policy covers only the host that sent it.
const HSTS = "max-age=31536000";

export async function httpsOnly(request: Request, serve: (request: Request) => Promise<Response>): Promise<Response> {
  const url = new URL(request.url);
  if (LOCAL.has(url.hostname)) return serve(request);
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
