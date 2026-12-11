// The one secret a Worker may hold that wrangler.jsonc cannot name. secrets.required lists the keys every Worker
// must have, and `wrangler types` types `env` from that list. The previous cookie key is on a Worker only during
// a planned key change (docs/runbook.md, "Changing the cookie key"), so it is declared here as optional.
declare namespace Cloudflare {
  interface Env {
    WORKOS_COOKIE_PASSWORD_PREVIOUS?: string;
  }
}
