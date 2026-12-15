import { isRouteErrorResponse, Links, Meta, Scripts, ScrollRestoration, useOutlet } from "react-router";
import { Shell } from "./components/Shell.tsx";
import "./app.css";

// The tab title of every page that names none of its own. A page that does, such as the public event page, replaces it.
export const meta = () => [{ title: "Crea" }];

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

// A page that matches a route brings its own shell. The bare root page shows the shell with names that say what goes
// there, until sign-in knows the team and the person.
export default function App() {
  return (
    useOutlet() ?? (
      <Shell organization={{ name: "Your team", slug: "your-team" }} member={{ name: "Your name" }}>
        <h1>Crea</h1>
      </Shell>
    )
  );
}

// A page a loader refused, such as the gate's 404, is drawn by this route. React Router passes a refusal's cookies on
// by itself and nothing else, so its Cache-Control is passed on here: the gate's answers depend on one browser's
// cookie, and no cache may keep them.
export function headers({ errorHeaders }: { errorHeaders?: Headers }) {
  const cacheControl = errorHeaders?.get("Cache-Control");
  return cacheControl ? { "Cache-Control": cacheControl } : {};
}

// A page a loader refused or failed draws this, with the words React Router's own fallback shows. That fallback also
// prints the whole error on the server, a second log line beside the request's own that can hold the address asked
// for and the error's full text. This one prints nothing: the request's line (app/lib/log.ts) carries the status and
// a cut-down reason. Its heading sits in a <main>, the landmark the design checks' accessibility scan asks every page
// for. `m1-19-closing-pages` gives these pages their real design.
export function ErrorBoundary({ error }: { error: unknown }) {
  return (
    <main>
      <h1>{isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : "Application Error"}</h1>
    </main>
  );
}
