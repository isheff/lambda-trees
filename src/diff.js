// Comparing two trees, and comparing two texts. No DOM in here.
import { diffArrays } from "diff";
import { scan, termTokens, parseTerm, isBlank, isIncomplete, preorder } from "./lambda.js";

// ---------- Trees ----------
const postorder = (n) => [...n.kids.flatMap(postorder), n];
/** A tree seen from one side ("a" or "b") only, in the form that diffTrees() returns. */
export const only = (n, side, todo = false) => ({ a: null, b: null, [side]: n, todo, kids: n.kids.map((k) => only(k, side, todo)) });

/**
 * Overlay two trees at the least cost, where a missing node costs 1 and a changed name costs 1.
 * A blank costs nothing, whatever is opposite it.
 * Returns a list of { a, b, kids, todo }: a and b are the matching nodes, or null where a tree has none, and
 * `todo` marks a blank and everything opposite it.
 * A node may be missing above a subtree that matches, which is what wrapping and unwrapping do.
 * Returns null if the trees are too big to compare while editing.
 */
export function diffTrees(A, B) {
  const as = postorder(A), bs = postorder(B), width = bs.length;
  if (as.length * width > 1e6) return null;
  const index = new Map([...as.map((n, i) => [n, i]), ...bs.map((n, i) => [n, i])]);
  const size = new Map();
  for (const n of [...as, ...bs]) size.set(n, n.kids.reduce((s, k) => s + size.get(k), 1));
  const table = new Int32Array(as.length * width);
  const cost = (a, b) => table[index.get(a) * width + index.get(b)];

  function best(a, b) {
    let min = Infinity, how;
    const consider = (c, h) => { if (c < min) { min = c; how = h; } };
    if (isBlank(a) || isBlank(b)) return { min: 0, how: "blank" };
    if (a.type === b.type) consider(a.kids.reduce((s, k, i) => s + cost(k, b.kids[i]), +renamed(a, b)), "match");
    for (const k of a.kids) consider(size.get(a) - size.get(k) + cost(k, b), k);
    for (const k of b.kids) consider(size.get(b) - size.get(k) + cost(a, k), k);
    consider(size.get(a) + size.get(b), "replace");
    return { min, how };
  }
  for (const a of as) for (const b of bs) table[index.get(a) * width + index.get(b)] = best(a, b).min;

  function build(a, b) {
    const { how } = best(a, b);
    if (how === "blank") return [{ a, b, todo: true, kids: [...only(a, "a", true).kids, ...only(b, "b", true).kids] }];
    if (how === "replace") return [only(a, "a"), only(b, "b")];
    if (how === "match") return [{ a, b, kids: a.kids.flatMap((k, i) => build(k, b.kids[i])) }];
    return a.kids.includes(how)
      ? [{ a, b: null, kids: a.kids.flatMap((k) => (k === how ? build(k, b) : only(k, "a"))) }]
      : [{ a: null, b, kids: b.kids.flatMap((k) => (k === how ? build(a, k) : only(k, "b"))) }];
  }
  return build(A, B);
}
/** Two different names. A missing name is not different, just missing. */
const renamed = (a, b) => a.name !== b.name && !!a.name && !!b.name;
/** "changed" for a real difference, "todo" for something left blank on one side, or "". */
export function status({ a, b, todo }) {
  if (todo) return "todo";
  if (!a || !b || renamed(a, b)) return "changed";
  return a.name === b.name ? "" : "todo";
}
export const differs = (u) => status(u) === "changed";
export const blanks = (...trees) => trees.flatMap(preorder).filter(isIncomplete).length;
export const overlayNodes = (list) => list.flatMap((u) => [u, ...overlayNodes(u.kids)]);

// ---------- Texts ----------
/** The tokens that are in the text: { from, to, space, key }, where `space` is the whitespace before it. */
function written(text) {
  let end = 0;
  return scan(text).map(({ key, from, to }) => {
    const space = text.slice(end, from);
    end = to;
    return { from, to, space, key };
  });
}
/**
 * The tokens that matter, each with `extras`, the optional parentheses before it. Omitted tokens are `implied`.
 * All the tokens of a region become one, with the originals in `parts`.
 */
function required(tokens, all) {
  const at = new Map(tokens.map((t) => [t.from, t])), out = [];
  let extras = [];
  all.forEach(({ key, at: from, extra, region }, i) => {
    let token = at.get(from);
    if (!token) { // stand in for it with the nearest written token, inside the parentheses or beside the name
      const step = key === "(" || key === "λ" ? 1 : -1;
      let j = i;
      while (all[j]?.at === null) j += step;
      token = { from: 0, to: 0, ...at.get(all[j]?.at), implied: true, key };
    }
    if (region !== undefined) {
      if (out.at(-1)?.region === region) out.at(-1).parts.push(token);
      else { out.push({ key: `?${region}`, region, parts: [token], extras }); extras = []; }
    } else if (extra) extras.push(token);
    else { out.push({ ...token, extras }); extras = []; }
  });
  return { tokens: out, tail: extras };
}
/** Label each blank, and what is opposite it in the other term, with the same number. */
function pairBlanks(A, B) {
  const regions = new Map(), names = new Map();
  if (blanks(A, B)) overlayNodes(diffTrees(A, B) ?? []).forEach((u, i) => {
    if (u.a && u.b && status(u) === "todo") for (const n of [u.a, u.b]) (u.todo ? regions : names).set(n, i);
  });
  return [regions, names];
}

/**
 * Match up the tokens of two texts. Returns [{ a, b, same, todo }], with null where a side has no token, or null if it
 * takes too long. If both texts are terms, notation does not count: extra parentheses, λx y. for λx. λy. and
 * so on are `same`, and so is a blank with anything opposite it, which is also `todo`. Otherwise only
 * whitespace is ignored.
 */
export function diffText(textA, textB) {
  const [rawA, rawB] = [written(textA), written(textB)];
  let A = { tokens: rawA, tail: [] }, B = { tokens: rawB, tail: [] };
  try {
    const terms = [parseTerm(textA), parseTerm(textB)], labels = pairBlanks(...terms);
    [A, B] = [required(rawA, termTokens(textA, terms[0], ...labels)), required(rawB, termTokens(textB, terms[1], ...labels))];
  } catch { /* not a term: compare as written */ }
  const parts = diffArrays(A.tokens.map((t) => t.key), B.tokens.map((t) => t.key), { timeout: 400 });
  if (!parts) return null;
  const steps = [];
  const pushExtras = (as = [], bs = []) => {
    for (let i = 0; i < Math.max(as.length, bs.length); i++) {
      const a = as[i] ?? null, b = bs[i] ?? null;
      if (a && b && a.key !== b.key) steps.push({ a, b: null, same: true }, { a: null, b, same: true });
      else steps.push({ a, b, same: true });
    }
  };
  const push = (a, b, same) => {
    if (!same && a && b && (a.parts || b.parts)) { push(a, null, same); push(null, b, same); return; }
    pushExtras(a?.extras, b?.extras);
    if (!a?.parts && !b?.parts) return steps.push({ a, b, same });
    const [as, bs] = [a?.parts ?? [], b?.parts ?? []];
    for (let k = 0; k < Math.max(as.length, bs.length); k++) steps.push({ a: as[k] ?? null, b: bs[k] ?? null, same: true, todo: true });
  };
  let a = [], b = [], i = 0, j = 0;
  const flush = () => { // changed runs are set against each other, token by token
    for (let k = 0; k < Math.max(a.length, b.length); k++) push(a[k] ?? null, b[k] ?? null, false);
    a = []; b = [];
  };
  for (const { count, added, removed } of parts) {
    if (removed) a.push(...A.tokens.slice(i, (i += count)));
    else if (added) b.push(...B.tokens.slice(j, (j += count)));
    else {
      flush();
      for (let k = 0; k < count; k++) push(A.tokens[i++], B.tokens[j++], true);
    }
  }
  flush();
  pushExtras(A.tail, B.tail);
  return steps;
}

/**
 * Where to add blank space so that each step sits at the same line and column in both texts,
 * wrapping both at the same places to fit `limit` columns.
 * Returns { a, b }, each { spaces: [{ pos, breaks, pad, gap }], changed: [{ from, to }], todo: [{ from, to }] }.
 */
export function alignText(steps, limit) {
  const sides = { a: { line: 0, col: 0, spaces: [], changed: [], todo: [] }, b: { line: 0, col: 0, spaces: [], changed: [], todo: [] } };
  for (const { a, b, same, todo } of steps) {
    const step = { a: a?.implied ? null : a, b: b?.implied ? null : b };
    for (const [k, t] of [["a", a], ["b", b]]) {
      if (t?.to > t?.from && !same) sides[k].changed.push({ from: t.from, to: t.to });
      if (t && todo && !t.implied) sides[k].todo.push({ from: t.from, to: t.to });
    }
    if (!step.a && !step.b) continue;
    let line = 0, col = 0, length = 0;
    for (const k of ["a", "b"]) {
      const s = sides[k], token = step[k];
      for (const c of token?.space ?? "") { // where the text itself puts this token
        if (c === "\n") { s.line++; s.col = 0; } else s.col += c === "\t" ? 4 - (s.col % 4) : 1;
      }
      if (s.line > line || (s.line === line && s.col > col)) ({ line, col } = s);
      if (token) length = Math.max(length, token.to - token.from); else if (!same) s.gap = true;
    }
    if (col > 2 && col + length > limit) { line++; col = 2; }
    for (const k of ["a", "b"]) {
      const s = sides[k], token = step[k];
      if (!token) continue;
      const breaks = line - s.line, pad = col - (breaks ? 0 : s.col);
      if (breaks || pad) s.spaces.push({ pos: token.from, breaks, pad, gap: !!s.gap && !breaks });
      Object.assign(s, { line, col: col + token.to - token.from, gap: false });
    }
  }
  return sides;
}
