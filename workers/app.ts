import { createRequestHandler, RouterContextProvider } from "react-router";
import { logged } from "../app/lib/log.ts";
import { httpsOnly } from "./https.ts";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

// Every request, the HTTPS redirect included, leaves one JSON log line (app/lib/log.ts). The context React Router
// hands each loader, action and the server entry carries what the line needs to know of the page.
export default {
  async fetch(request) {
    return logged(request, new RouterContextProvider(), (req, context) =>
      httpsOnly(req, (served) => requestHandler(served, context), import.meta.env.DEV),
    );
  },
} satisfies ExportedHandler<Env>;
