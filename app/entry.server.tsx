// React Router's own server entry for web runtimes (entry.server.web.tsx in @react-router/dev 8.5.3), with two
// changes: handleError, and onError noting a failure part-way through the stream on the request's line. React Router calls it for every error a loader or action throws, in place of its default,
// which prints the whole error, stack and all, as a second line beside the request's own. Here the error's reason,
// cut down so it carries nothing personal (errorReason in app/lib/log.ts), goes on the request's one log line.
import type { EntryContext, HandleErrorFunction, RouterContextProvider } from "react-router";
import { isRouteErrorResponse, ServerRouter } from "react-router";
import { isbot } from "isbot";
import { renderToReadableStream } from "react-dom/server";
import { noteFailure } from "./lib/log.ts";

export const streamTimeout = 5_000;

// A refusal React Router makes itself, such as "no route matches", is already told by the line's status. A request
// the browser gave up on is not a failure of Crea's.
export const handleError: HandleErrorFunction = (error, { request, context }) => {
  if (request.signal.aborted || isRouteErrorResponse(error)) return;
  noteFailure(context, error);
};

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  loadContext: RouterContextProvider,
) {
  // https://httpwg.org/specs/rfc9110.html#HEAD
  if (request.method.toUpperCase() === "HEAD") {
    return new Response(null, { status: responseStatusCode, headers: responseHeaders });
  }

  let shellRendered = false;
  const userAgent = request.headers.get("user-agent");

  const body = await renderToReadableStream(<ServerRouter context={routerContext} url={request.url} />, {
    signal: AbortSignal.timeout(streamTimeout + 1000),
    onError(error: unknown) {
      responseStatusCode = 500;
      // An error while the page streams on after its first part has been sent goes on the request's own line, which
      // logged (app/lib/log.ts) writes only once the body has ended. Errors before that reject and reach handleError.
      if (shellRendered) noteFailure(loadContext, error);
    },
  });
  shellRendered = true;

  // Bots, and SPA mode renders, wait for the whole page.
  if ((userAgent && isbot(userAgent)) || routerContext.isSpaMode) {
    await body.allReady;
  }

  responseHeaders.set("Content-Type", "text/html");
  return new Response(body, { headers: responseHeaders, status: responseStatusCode });
}
