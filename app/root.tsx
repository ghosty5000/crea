import { Links, Meta, Scripts, ScrollRestoration, useOutlet } from "react-router";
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
