// A second local runner whose Worker holds two cookie keys, for the live proof of a planned key change.
//
// The local runner hands the Worker only the keys wrangler.jsonc names under secrets.required, whatever else is in
// its environment. A key named there must be on every deployed Worker, or wrangler refuses to deploy, and the
// previous cookie key is on a Worker only during the seven days of a planned change. So no setting in this
// repository gives the local runner a previous key. This starts a runner from a copy of the app (copied-runner.ts)
// whose wrangler.jsonc names WORKOS_COOKIE_PASSWORD_PREVIOUS as well.
import { startCopiedRunner } from "./copied-runner.ts";
import type { CopiedRunner } from "./copied-runner.ts";

const CURRENT = '"WORKOS_COOKIE_PASSWORD"]';

export type TwoKeyRunner = CopiedRunner;

// Starts the copy's runner with `previousPassword` as its previous key. `stop` ends the runner and deletes the copy.
export function startTwoKeyRunner(previousPassword: string): Promise<TwoKeyRunner> {
  return startCopiedRunner({
    prefix: "crea-live-two-keys-",
    config: (config) => {
      if (config.split(CURRENT).length !== 2) throw new Error(`wrangler.jsonc no longer ends its required keys with ${CURRENT}, so the copy cannot name the previous key`);
      return config.replace(CURRENT, '"WORKOS_COOKIE_PASSWORD", "WORKOS_COOKIE_PASSWORD_PREVIOUS"]');
    },
    env: { WORKERS_CI_COMMIT_SHA: process.env.WORKERS_CI_COMMIT_SHA ?? "a-copy-with-two-cookie-keys", WORKOS_COOKIE_PASSWORD_PREVIOUS: previousPassword },
  });
}
