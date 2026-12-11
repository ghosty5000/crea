import { env } from "cloudflare:workers";
import { startSignIn } from "../lib/auth.ts";

export function loader({ request }: { request: Request }) {
  return startSignIn(request, env, import.meta.env.DEV);
}
