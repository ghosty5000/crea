// Crea's own lint rules, loaded by .oxlintrc.json. Each rule turns a review comment that kept coming back into an
// error, and its message says the fix, so an agent can act on it without the review.

type Node = { type: string; name?: string; key?: Node; callee?: Node; object?: Node; property?: Node; arguments?: Node[]; properties?: Node[] };
type Context = { report(problem: { node: Node; message: string }): void };

const isFetch = (callee: Node | undefined) =>
  callee?.type === "Identifier"
    ? callee.name === "fetch"
    : callee?.type === "MemberExpression" && callee.object?.name === "globalThis" && callee.property?.name === "fetch";

// Only an init object written in place shows its signal; an init held in a variable could lack one, so it is refused too.
const hasSignal = (init: Node | undefined) =>
  init?.type === "ObjectExpression" && (init.properties ?? []).some((p) => p.type === "Property" && p.key?.name === "signal");

const fetchNeedsDeadline = {
  create: (context: Context) => ({
    CallExpression(node: Node) {
      if (!isFetch(node.callee) || hasSignal(node.arguments?.[1])) return;
      context.report({
        node,
        message:
          "fetch has no deadline. A server that takes the connection and never answers stalls this code for good, and a failed connection throws. " +
          "Write the init object in place with `signal: AbortSignal.timeout(<ms>)`, and catch the rejection where the caller can answer with a retry or an error " +
          "(review findings on #3 and #22).",
      });
    },
  }),
};

export default { meta: { name: "crea" }, rules: { "fetch-needs-deadline": fetchNeedsDeadline } };
