import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Crea's own lint rules, loaded by .oxlintrc.json. Each rule turns a review comment that kept coming back into an
// error, and its message says the fix, so an agent can act on it without the review.

type Node = {
  type: string;
  name?: string;
  // A Literal's value, or the pattern a Property of an ObjectPattern fills.
  value?: unknown;
  computed?: boolean;
  key?: Node;
  callee?: Node;
  object?: Node;
  property?: Node;
  arguments?: Node[];
  properties?: Node[];
  expressions?: Node[];
  quasis?: { value?: { cooked?: string } }[];
  id?: Node;
  init?: Node;
  left?: Node;
  right?: Node;
  expression?: Node;
  argument?: Node;
  source?: Node;
  specifiers?: Node[];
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

// The methods of a D1 database or D1 session that run or prepare a query.
const D1_METHODS = new Set(["prepare", "batch", "exec", "dump", "withSession"]);
// What a database handle is called where one is passed around. `env.DB` is the Worker's binding.
const DATABASE_NAMES = new Set(["db", "DB", "database"]);

// A name written as a template with nothing filled in, `prepare`, is as fixed as "prepare".
const fixedName = (key: Node | undefined, computed: boolean | undefined) =>
  key?.type === "TemplateLiteral" && key.expressions?.length === 0 ? key.quasis?.[0]?.value?.cooked : staticName(key, computed);

const namesDatabase = (node: Node | undefined) =>
  node?.type === "Identifier" ? DATABASE_NAMES.has(node.name ?? "") : node?.type === "MemberExpression" && DATABASE_NAMES.has(String(fixedName(node.property, node.computed)));

// A pattern such as `{ [name]: run }`, whose key is worked out when the code runs.
const takesUnknownName = (pattern: Node | undefined) =>
  pattern?.type === "ObjectPattern" && (pattern.properties ?? []).some((property) => property.type === "Property" && fixedName(property.key, property.computed) === undefined);

// `env.DB!`, `(env.DB as D1Database)` and `await db` are still the database.
const unwrapped = (node: Node | undefined): Node | undefined =>
  node && ["TSNonNullExpression", "TSAsExpression", "TSSatisfiesExpression", "ParenthesizedExpression", "AwaitExpression", "ChainExpression"].includes(node.type)
    ? unwrapped(node.expression ?? node.argument)
    : node;

const DB_MESSAGE =
  "Only app/lib/store.ts may reach the database. A query written here skips the membership check that keeps organizations apart (STACK.md hard limit 5). " +
  "Add a function to app/lib/store.ts that takes an OrgAccess, or use publicEvent for a guest page, and call that. " +
  "If this is not a database, as with a RegExp's exec, write it another way, such as text.match(pattern).";

// What a pattern's key is filled into: `conn` in `{ DB: conn }` and in `{ DB: conn = fallback }`.
const target = (property: Node): Node | undefined => {
  const value = property.value as Node | undefined;
  return value?.type === "AssignmentPattern" ? value.left : value;
};
const keepsDatabaseName = (node: Node | undefined) => node?.type === "Identifier" && DATABASE_NAMES.has(node.name ?? "");

const ALIAS_MESSAGE =
  "A database handle keeps its name (db, DB or database) outside app/lib/store.ts. Under another name, a query on it is not seen by the rule that keeps " +
  "queries in the store (STACK.md hard limit 5). Pass env.DB straight to a store function instead of holding it in a variable.";

const dbOnlyInStore = {
  create: (context: Context) => {
    // `const { [name]: run } = env.DB` takes a method whose name is unknown here. `const conn = env.DB` hides the handle.
    const taken = (node: Node, to: Node | undefined, from: Node | undefined) => {
      if (!namesDatabase(unwrapped(from))) return;
      if (takesUnknownName(to)) context.report({ node, message: DB_MESSAGE });
      else if (to?.type === "Identifier" && !keepsDatabaseName(to)) context.report({ node, message: ALIAS_MESSAGE });
    };
    return {
      // Any use of the method, called or not, so `const run = db.prepare` and `db.prepare?.(sql)` are caught too.
      MemberExpression(node: Node) {
        const name = fixedName(node.property, node.computed);
        if (typeof name === "string" ? D1_METHODS.has(name) : name === undefined && namesDatabase(unwrapped(node.object))) context.report({ node, message: DB_MESSAGE });
      },
      // `const { prepare } = db`, and what a key named like a database is filled into: `{ DB: conn }` hides the handle and
      // `{ DB: { [name]: run } }` takes a method whose name is unknown here. This sees nested patterns and parameters too.
      ObjectPattern(node: Node) {
        for (const property of node.properties ?? []) {
          if (property.type !== "Property") continue;
          const name = fixedName(property.key, property.computed);
          if (typeof name !== "string") continue;
          if (D1_METHODS.has(name)) context.report({ node: property, message: DB_MESSAGE });
          else if (!DATABASE_NAMES.has(name)) continue;
          else if (takesUnknownName(target(property))) context.report({ node: property, message: DB_MESSAGE });
          else if (target(property)?.type === "Identifier" && !keepsDatabaseName(target(property))) context.report({ node: property, message: ALIAS_MESSAGE });
        }
      },
      VariableDeclarator: (node: Node) => taken(node, node.id, node.init),
      AssignmentExpression: (node: Node) => taken(node, node.left, node.right),
    };
  },
};

// The operator's writes (take a page down, remove a member) take an OperatorAccess, which only operatorAccess in
// app/lib/store.ts makes. They are for the commands in scripts/ops/, which the operator runs by hand, so no page or
// request may reach them. A store export is reached by naming it in an import, by importing the whole module, or by
// re-exporting it; each is refused here, and so is the name written as text, as in store["operatorAccess"].
const OPERATOR = "operatorAccess";
const OPERATOR_MESSAGE =
  "operatorAccess is for the operator's commands in scripts/ops/ only. A page or request that holds one can take down " +
  "any team's events and remove any team's members, without a membership check (STACK.md hard limit 5). Use accessFor " +
  "for a signed-in page, or add the action to scripts/ops/.";
const STORE_MESSAGE =
  "Import what you use from the store by name. A whole-module import or re-export of app/lib/store.ts lets code reach " +
  "operatorAccess by a name worked out when it runs, which the rule that keeps it out of app/ and workers/ cannot see.";
// The store, by any relative path or extension, and with any query or hash the bundler strips: ./store.ts,
// ../lib/store, ~/lib/store.js, ./store.ts?x.
const isStore = (source: Node | undefined) => typeof source?.value === "string" && /(^|\/)store(\.[cm]?[jt]sx?)?$/i.test(source.value.replace(/[?#].*$/s, ""));
const mentionsOperator = (text: unknown) => typeof text === "string" && text.includes(OPERATOR);
// The operator's own modules hold operatorAccess and use it. Code in app/ or workers/ that imports one of them reaches
// the operator's writes without naming operatorAccess.
const SCRIPTS_MESSAGE =
  "Nothing in app/ or workers/ imports from scripts/. The operator's commands in scripts/ops/ hold operatorAccess, so a page " +
  "that imports one can take down any team's events or remove any team's members (STACK.md hard limit 5). Move what you need into app/lib/.";
const fromScripts = (source: Node | undefined) => typeof source?.value === "string" && /(^|\/)scripts(\/|$)/.test(source.value);
// import.meta.glob and a CommonJS require load modules by a pattern or a path the import rules above do not see.
const LOADER_MESSAGE =
  "Load modules with a plain import of a named export. import.meta.glob, require and createRequire reach modules, the store " +
  "among them, by a pattern or path that the rule keeping operatorAccess out of app/ and workers/ cannot see (STACK.md hard limit 5).";
const isImportMeta = (node: Node | undefined) => node?.type === "MetaProperty";
const sourceOf = (node: Node) => {
  const source = node.source;
  if (isStore(source)) return STORE_MESSAGE;
  if (fromScripts(source)) return SCRIPTS_MESSAGE;
  if (source?.value === "module" || source?.value === "node:module") return LOADER_MESSAGE;
  return null;
};

const noOperatorAccess = {
  create: (context: Context) => ({
    Identifier(node: Node) {
      if (node.name === OPERATOR) context.report({ node, message: OPERATOR_MESSAGE });
    },
    Literal(node: Node) {
      if (mentionsOperator(node.value)) context.report({ node, message: OPERATOR_MESSAGE });
    },
    TemplateLiteral(node: Node) {
      if ((node.quasis ?? []).some((q) => mentionsOperator(q.value?.cooked))) context.report({ node, message: OPERATOR_MESSAGE });
    },
    ImportDeclaration(node: Node) {
      if (isStore(node.source)) {
        if ((node.specifiers ?? []).some((s) => s.type === "ImportNamespaceSpecifier")) context.report({ node, message: STORE_MESSAGE });
        return;
      }
      const message = sourceOf(node);
      if (message) context.report({ node, message });
    },
    // import("./store.ts"), whose result holds every export. A source worked out when the code runs could be the store.
    ImportExpression(node: Node) {
      if (node.source?.type !== "Literal") return context.report({ node, message: STORE_MESSAGE });
      const message = sourceOf(node);
      if (message) context.report({ node, message });
    },
    ExportAllDeclaration(node: Node) {
      const message = sourceOf(node);
      if (message) context.report({ node, message });
    },
    // export { x } from "../../scripts/ops/take-down.ts". A named re-export of the store is seen by its names.
    ExportNamedDeclaration(node: Node) {
      if (fromScripts(node.source)) context.report({ node, message: SCRIPTS_MESSAGE });
    },
    // import.meta.glob(...), import.meta.globEager(...): any glob on import.meta.
    MemberExpression(node: Node) {
      const name = staticName(node.property, node.computed);
      if (isImportMeta(node.object) && typeof name === "string" && name.startsWith("glob")) context.report({ node, message: LOADER_MESSAGE });
    },
    // require(...), createRequire(...) and module.createRequire(...).
    CallExpression(node: Node) {
      const callee = node.callee;
      const name = callee?.type === "Identifier" ? callee.name : callee?.type === "MemberExpression" ? staticName(callee.property, callee.computed) : undefined;
      if (name === "require" || name === "createRequire") context.report({ node, message: LOADER_MESSAGE });
    },
  }),
};

// Rules that a disable comment could turn off. oxlint has no setting that ignores disable comments, so `npm run lint`
// also runs this file, which refuses them in app/ and workers/: one that names a Crea rule, with or without the
// `crea/` prefix, and one that names no rule, which turns every rule off (independent evaluator of m1-09).
const CREA_RULES = ["fetch-needs-deadline", "db-only-in-store", "no-operator-access"];
const DIRECTIVE = /\/[/*]\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?(?![\w-])([^\n]*)/g;

// Each disable comment in `code` that is refused, as written.
export function refusedDirectives(code: string): string[] {
  const refused: string[] = [];
  for (const match of code.matchAll(DIRECTIVE)) {
    // What the comment names: up to the end of a block comment, which may run over several lines (review finding on
    // PR 37: oxlint honours a rule named on the second line), and before a `--` reason.
    const block = match[0].startsWith("/*");
    const end = block ? code.indexOf("*/", match.index) : -1;
    const text = block ? code.slice(match.index + match[0].length - match[1].length, end === -1 ? code.length : end) : match[1];
    const named = text.split("*/")[0].split(/\s--/)[0].trim();
    const rules = named.split(/[\s,]+/).filter(Boolean);
    if (rules.length === 0 || rules.some((rule) => rule.startsWith("crea/") || CREA_RULES.includes(rule))) refused.push((block ? code.slice(match.index, end === -1 ? code.length : end) : match[0]).split("*/")[0].trim());
  }
  return refused;
}

// Every source file under app/ and workers/ of `root`, with each refused disable comment.
export function scanDirectives(root: string): { file: string; comment: string }[] {
  const found: { file: string; comment: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (/\.[cm]?[jt]sx?$/.test(entry.name)) for (const comment of refusedDirectives(readFileSync(join(root, path), "utf8"))) found.push({ file: path, comment });
    }
  };
  for (const dir of ["app", "workers"]) if (existsSync(join(root, dir))) walk(dir);
  return found;
}

export default { meta: { name: "crea" }, rules: { "fetch-needs-deadline": fetchNeedsDeadline, "db-only-in-store": dbOnlyInStore, "no-operator-access": noOperatorAccess } };

// `node scripts/lint/crea.ts`, the second half of `npm run lint`, run from the repository's root.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = scanDirectives(process.cwd());
  for (const { file, comment } of found) {
    console.error(`${file}: \`${comment}\` turns off a Crea rule or every rule. Crea's rules hold STACK.md's hard limits, so app/ and workers/ never turn them off; change the code so the rule passes.`);
  }
  if (found.length > 0) process.exitCode = 1;
}
