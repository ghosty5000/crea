// Crea's own lint rules, loaded by .oxlintrc.json. Each rule turns a review comment that kept coming back into an
// error, and its message says the fix, so an agent can act on it without the review.

type Node = {
  type: string;
  name?: string;
  value?: unknown;
  computed?: boolean;
  key?: Node;
  callee?: Node;
  object?: Node;
  property?: Node;
  arguments?: Node[];
  properties?: Node[];
};
type Context = { report(problem: { node: Node; message: string }): void };

// The name a key or member names as written: `fetch` and `"fetch"`, but not `[name]`, whose value is unknown here.
const staticName = (key: Node | undefined, computed: boolean | undefined) =>
  key?.type === "Literal" ? key.value : !computed && key?.type === "Identifier" ? key.name : undefined;

const isFetch = (callee: Node | undefined) =>
  callee?.type === "Identifier"
    ? callee.name === "fetch"
    : callee?.type === "MemberExpression" && callee.object?.name === "globalThis" && staticName(callee.property, callee.computed) === "fetch";

// Only an init object written in place shows its signal, and only when nothing after it can replace the signal: no
// spread and no key whose name is unknown here. An init held in a variable could lack one, so it is refused too.
function hasSignal(init: Node | undefined): boolean {
  if (init?.type !== "ObjectExpression") return false;
  const properties = init.properties ?? [];
  const signal = properties.map((p) => p.type === "Property" && staticName(p.key, p.computed) === "signal").lastIndexOf(true);
  const mayReplace = (p: Node) => p.type === "SpreadElement" || staticName(p.key, p.computed) === undefined;
  return signal !== -1 && !properties.slice(signal + 1).some(mayReplace);
}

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
