// The two conversions, and operations on trees. No DOM in here.
// A node is { id, type: "var" | "lam" | "app" | "hole", name, kids }.
// A "hole" is a spot that has not been filled in yet, written ? in the text. A lambda can also lack a name: λ?. x
import { parse as parseRaw } from "./parser.gen.js";

export const ARITY = { hole: 0, var: 0, lam: 1, app: 2 };

let nextId = 0;
export const mk = (type, name = "", kids = []) => ({ id: ++nextId, type, name, kids });
export const hole = () => mk("hole");
/** Same tree, new ids. */
export const fresh = (n) => mk(n.type, cleanName(n.name), n.kids.map(fresh));
/** A variable that was never given a name is just a hole. */
export const isBlank = (n) => n.type === "hole" || (n.type === "var" && !n.name);
export const settle = (n) => (isBlank(n) ? { ...n, type: "hole" } : { ...n, kids: n.kids.map(settle) });

/** What has to be added to the end of an unfinished text to make it a term: "f (λx" needs ". ?)". */
export function missing(text) {
  const tokens = scan(text), last = tokens.at(-1), at = (kind) => tokens.findLastIndex((t) => t.kind === kind);
  let add = "";
  if (at("lam") > at("dot")) add = last.kind === "lam" ? "?. ?" : ". ?";
  else if (!last || last.kind === "open") add = "?";
  else if (last.kind === "dot") add = " ?";
  return add + ")".repeat(tokens.filter((t) => t.kind === "open").length);
}
/** The parser's own tree, which also says where everything was written. */
export const parseTerm = (text) => parseRaw(text + missing(text));

/** Where a part of parseTerm()'s tree is in the text. */
export function span(n) {
  const inside = n.kids.map(span), starts = [n.at, n.lam, ...(n.parens ?? []).map((p) => p[0]), ...inside.map((s) => s.from)];
  const ends = [n.at + (n.name.length || 1), ...(n.parens ?? []).map((p) => p[1] + 1), ...inside.map((s) => s.to)];
  return { from: Math.min(...starts.filter((x) => x != null)), to: Math.max(...ends.filter((x) => x >= 0)) };
}

/** Text to tree. Fills in what is missing at the end; throws an error with { message, from, to } for anything else. */
export function parse(text) {
  try {
    return fresh(parseTerm(text));
  } catch (e) {
    if (!e.location) throw Object.assign(new Error("This term is nested too deeply"), { from: 0, to: text.length });
    const wanted = [...new Set(e.expected.filter((x) => x.description !== "whitespace")
      .map((x) => x.description ?? (x.type === "class" ? "λ" : x.type === "end" ? "the end" : x.text)))];
    const found = e.found == null ? "the text ends" : `found ${e.found}`;
    const message = `Expected ${wanted.join(" or ")}, but ${found}`;
    const from = Math.max(0, Math.min(e.location.start.offset, text.length - 1));
    throw Object.assign(new Error(message), { from, to: Math.min(from + 1, text.length) });
  }
}

/** Tree to text, with the fewest parentheses (except that a lambda argument always gets them). */
export function print(n) {
  if (isBlank(n)) return "?";
  if (n.type === "var") return n.name;
  if (n.type === "lam") return `λ${n.name || "?"}. ${print(n.kids[0])}`;
  const [f, a] = n.kids;
  const wrap = (m, yes) => (yes ? `(${print(m)})` : print(m));
  return `${wrap(f, f.type === "lam")} ${wrap(a, a.kids.length > 0)}`;
}

/**
 * The tokens of print(parse(text)), tied to where they are in `text`: { key, at }, in order. `at` is null for a
 * token the text leaves out, as in λx y. for λx. λy. and { key, at, extra: true } is a parenthesis that print() drops.
 * `regions` maps parts of `tree` (and `names`, lambdas) to a label for their tokens (or their name's token).
 */
export function termTokens(text, tree = parseTerm(text), regions = new Map(), names = new Map()) {
  const out = [];
  const walk = (n, needed, region = regions.get(n)) => { // the same cases as print()
    const add = (key, at, extra = false, label = region) => out.push({ key, at: at < text.length ? at : null, extra, region: label });
    const parens = n.parens ?? [], outer = needed ? parens.slice(1) : parens;
    for (const [open] of [...outer].reverse()) add("(", open, true);
    if (needed) add("(", parens[0]?.[0] ?? null);
    if (!n.kids.length) add(n.name || "?", n.at);
    else if (n.type === "lam") { add("λ", n.lam); add(`λ${n.name || "?"}`, n.at, false, region ?? names.get(n)); add(".", n.dot); walk(n.kids[0], false, region); }
    else { const [f, a] = n.kids; walk(f, f.type === "lam", region); walk(a, a.kids.length > 0, region); }
    if (needed) add(")", parens[0]?.[1] ?? null);
    for (const [, close] of outer) add(")", close, true);
  };
  walk(tree, false);
  return out;
}

/** Remove the characters a name cannot contain. */
export const cleanName = (s) => s.replace(/[\sλ\\().?]/g, "");

/** The ids of the variable nodes that no lambda above them binds. */
export function freeIds(n, scope = []) {
  if (n.type === "var") return new Set(n.name && !scope.includes(n.name) ? [n.id] : []);
  const inner = n.type === "lam" ? [...scope, n.name] : scope;
  return new Set(n.kids.flatMap((k) => [...freeIds(k, inner)]));
}

/**
 * Tokens for highlighting: { kind, key, from, to, depth }, where kind is "lam", "dot", "binder", "bound", "free",
 * "blank", "paren", "open" (never closed) or "bad" (closes nothing), and key tells a binder from a variable. Works on unfinished text too: a lambda's scope runs to the
 * parenthesis that closes around it, or to the end.
 */
export function scan(text) {
  const tokens = [], open = [];
  let scope = [], binding = false;
  for (const { 0: t, index: from } of text.matchAll(/[λ().?]|[^\sλ().?]+/g)) {
    const add = (kind, depth) => tokens[tokens.push({ kind, key: binding && t !== "λ" ? `λ${t}` : t, from, to: from + t.length, depth }) - 1];
    if (t === "λ") { binding = true; add("lam"); }
    else if (t === ".") { binding = false; add("dot"); }
    else if (t === "(") open.push({ token: add("paren", open.length), scope });
    else if (t === ")") {
      if (!open.length) { add("bad"); continue; }
      ({ scope } = open.pop());
      add("paren", open.length);
    } else if (t === "?") add("blank");
    else if (binding) { scope = [...scope, t]; add("binder"); }
    else add(scope.includes(t) ? "bound" : "free");
  }
  for (const { token } of open) token.kind = "open";
  return tokens;
}

export const preorder = (n) => [n, ...n.kids.flatMap(preorder)];
export const isIncomplete = (n) => n.type === "hole" || (n.type !== "app" && !n.name);
export const find = (tree, id) => preorder(tree).find((n) => n.id === id);
/** Rebuild the tree, replacing each node whose id is in the map. */
export const replace = (n, map) =>
  map.has(n.id) ? map.get(n.id) : { ...n, kids: n.kids.map((k) => replace(k, map)) };

export function setType(n, type) {
  const kids = [...n.kids, hole(), hole()].slice(0, ARITY[type]);
  return { ...n, type, name: type === "app" || type === "hole" ? "" : n.name, kids };
}
/** Put a new lambda or application above n; n becomes the body or the function. */
export const wrap = (n, type) => setType(mk(type, "", [n]), type);

/** Both trees under one parent, so that every operation on a tree also works across the two. */
export const pair = (top, bottom) => ({ id: 0, type: "pair", name: "", kids: [top, bottom] });

/**
 * What dropping `item` on the node `targetId` would do: { label, tree, focus }, or null for nothing.
 * `item` is { type } for a new node from the palette, or { id } for a node already in the tree.
 * `tree` may be a pair().
 */
export function planDrop(tree, item, targetId, copy) {
  const target = find(tree, targetId);
  if (!target || item.id === targetId) return null;
  const put = (label, node, more = []) =>
    ({ label, focus: node.id, tree: replace(tree, new Map([[targetId, node], ...more])) });
  const empty = target.type === "hole";

  if (item.type) {
    if (empty || item.type === "var") return put(empty ? "Place here" : "Replace", setType(target, item.type));
    return put("Wrap", wrap(target, item.type));
  }
  const source = find(tree, item.id);
  if (!source) return null;
  if (copy) return put(empty ? "Copy here" : "Replace with copy", fresh(source));
  if (find(source, targetId)) return null; // cannot move a node inside itself
  if (find(target, item.id)) return put("Replace", source); // dropped on an ancestor
  return empty ? put("Move here", source, [[item.id, hole()]]) : put("Swap", source, [[item.id, target]]);
}
