import { createRequestHandler } from "react-router";
import { httpsOnly } from "./https.ts";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request) {
    return httpsOnly(request, requestHandler, import.meta.env.DEV);
  },
} satisfies ExportedHandler<Env>;
