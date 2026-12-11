import { env } from "cloudflare:workers";
import { finishSignIn } from "../lib/auth.ts";

export function loader({ request }: { request: Request }) {
  return finishSignIn(request, env, import.meta.env.DEV);
}
