import test from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { parse, print, mk, cleanName, planDrop, preorder, freeIds, scan, pair, settle, missing, parseTerm, span, termTokens, ARITY } from "../src/lambda.js";
import { diffTrees, overlayNodes, differs, diffText, alignText } from "../src/diff.js";
import { review, EXERCISES, CHECKS } from "../src/quiz.js";

const H = () => mk("hole");
const strip = (n) => [n.type, n.name, ...n.kids.map(strip)]; // ignore ids
const V = (x) => mk("var", x), L = (x, b) => mk("lam", x, [b]), A = (f, a) => mk("app", "", [f, a]);

// ->;<-  is `normal`. The law that matters is  <-;-> = id  on trees, because it implies
// ->;<-;->;<-  =  ->;(<-;->);<-  =  ->;<-   for every text that parses.
const normal = (s) => print(parse(s));
const treeLaw = (t) => assert.deepEqual(strip(parse(print(t))), strip(t));

test("<-;-> is the identity on every tree with up to 6 nodes over two names and blanks", () => {
  const names = ["x", "yz"], bySize = [[]];
  let count = 0;
  for (let n = 1; n <= 6; n++) {
    bySize[n] = n === 1 ? [...names.map(V), H()] : bySize[n - 1].flatMap((b) => [...names, ""].map((x) => L(x, b)));
    for (let i = 1; i < n - 1; i++)
      for (const f of bySize[i]) for (const a of bySize[n - 1 - i]) bySize[n].push(A(f, a));
    for (const t of bySize[n]) { treeLaw(t); count++; }
  }
  console.log(`  checked ${count} trees`);
});

const name = fc.string({ unit: "binary", minLength: 1, maxLength: 5 }).map(cleanName).filter(Boolean);
const { tree } = fc.letrec((tie) => ({
  tree: fc.oneof({ depthSize: "large", withCrossShrink: true }, name.map(V), fc.constant(null).map(H),
    fc.tuple(fc.oneof(name, fc.constant("")), tie("tree")).map(([x, b]) => L(x, b)), fc.tuple(tie("tree"), tie("tree")).map(([f, a]) => A(f, a))),
}));

test("<-;-> is the identity on random trees with arbitrary Unicode names", async () => {
  const sizes = [];
  await fc.assert(fc.property(tree, (t) => { sizes.push(preorder(t).length); treeLaw(t); }), { numRuns: 20000 });
  sizes.sort((a, b) => a - b);
  console.log(`  tree sizes: median ${sizes[10000]}, 90th percentile ${sizes[18000]}, largest ${sizes.at(-1)}`);
});

test("->;<- equals ->;<-;->;<- on random messy text", async () => {
  const ws = fc.stringMatching(/^[ \n\t]{0,2}$/);
  const { term } = fc.letrec((tie) => ({
    term: fc.oneof({ depthSize: "large" }, name, fc.constant("?"),
      fc.tuple(fc.constantFrom("λ", "\\"), ws, fc.array(name, { minLength: 1, maxLength: 3 }), ws, tie("term"))
        .map(([l, w, xs, v, b]) => `${l}${w}${xs.join(" ")}${v}.${w}${b}`),
      fc.tuple(tie("term"), ws, tie("term")).map(([f, w, a]) => `${f} ${w}${a}`),
      fc.tuple(ws, tie("term"), ws).map(([w, t, v]) => `(${w}${t}${v})`)),
  }));
  await fc.assert(fc.property(term, (s) => {
    const once = normal(s);
    assert.equal(normal(once), once);
    assert.deepEqual(strip(parse(once)), strip(parse(s))); // normalising never changes the meaning
  }), { numRuns: 20000 });
});

test("->;<- equals ->;<-;->;<- on every string of up to 7 symbols that parses", () => {
  let ok = 0;
  const go = (s, n) => {
    let once = null;
    try { once = normal(s); } catch { /* not a term */ }
    if (once !== null) { ok++; assert.equal(normal(once), once); }
    if (n) for (const c of "λ.() x?") go(s + c, n - 1);
  };
  go("", 7);
  console.log(`  checked ${ok} strings that parse`);
});

test("an unnamed variable is a blank", () => {
  assert.equal(print(A(V(""), V("x"))), "? x");
  assert.deepEqual(strip(settle(A(V(""), V("x")))), strip(parse("? x")));
});

// Few names, so that shadowing and capture happen often.
const few = fc.constantFrom("x", "y", "z");
const { small } = fc.letrec((tie) => ({
  small: fc.oneof({ depthSize: "large", withCrossShrink: true }, few.map(V),
    fc.tuple(few, tie("small")).map(([x, b]) => L(x, b)), fc.tuple(tie("small"), tie("small")).map(([f, a]) => A(f, a))),
}));
const inTree = (t) => { const free = freeIds(t); return preorder(t).filter((n) => n.type === "var").map((n) => (free.has(n.id) ? "free" : "bound")); };
const inText = (s) => scan(s).map((t) => t.kind).filter((k) => k === "free" || k === "bound");

test("the text and the tree agree on which variables are free", async () => {
  await fc.assert(fc.property(small, (t) => assert.deepEqual(inText(print(t)), inTree(t))), { numRuns: 20000 });
  for (const s of ["f λx.x y", "(λx y.x z y) x", "λx.(λx.x) x", "(λx.x) λy.x y", "((λx.(x))) x"])
    assert.deepEqual(inText(s), inTree(parse(s)), s);
  assert.deepEqual(inText("(λx. x) x"), ["bound", "free"]);
  assert.deepEqual(inText("λx. (λy. x y) y"), ["bound", "bound", "free"]);
  assert.deepEqual(inText("(λx. x ("), ["bound"]);
});

test("conventions", () => {
  const same = (a, b) => assert.equal(normal(a), b);
  same("a b c", "a b c");
  same("a (b c)", "a (b c)");
  same("(a b) c", "a b c");
  same("\\x y.x y", "λx. λy. x y");
  same("(λx.x) y", "(λx. x) y");
  same("λx.x y", "λx. x y");
  same("f λx.x y", "f (λx. x y)");
  same("((x))", "x");
  same("x?", "x ?");
  same("f ? (? x)", "f ? (? x)");
  same("λ? x. ?", "λ?. λx. ?");
  for (const [a, b] of [["", "?"], [" ", "?"], ["(", "?"], ["λ", "λ?. ?"], ["λx", "λx. ?"], ["λx.", "λx. ?"], ["f (g x", "f (g x)"], ["f (λx", "f (λx. ?)"], ["((f", "f"], ["f λx y. (", "f (λx. λy. ?)"]]) same(a, b);
  for (const bad of [")", "λ.x", "x)", "()", "x.y", "f () x", "λλx", "λx y) z"]) assert.throws(() => parse(bad), { name: "Error" }, bad);
});

test("the name cleaner and the grammar agree on every BMP character", () => {
  for (let c = 0; c < 0x10000; c++) {
    const s = String.fromCharCode(c);
    let isName = false;
    try { const t = parse(`a${s}b`); isName = t.type === "var" && t.name === `a${s}b`; } catch { /* no */ }
    assert.equal(isName, cleanName(s) === s, `U+${c.toString(16)}`);
  }
});

test("every drop leaves a well-formed tree with unique ids", async () => {
  await fc.assert(fc.property(tree, fc.nat(), fc.nat(), fc.boolean(), fc.constantFrom(null, "var", "lam", "app"), (t, i, j, copy, type) => {
    const all = preorder(t), pick = (k) => all[k % all.length].id;
    const plan = planDrop(t, type ? { type } : { id: pick(i) }, pick(j), copy);
    if (!plan) return;
    const after = preorder(plan.tree);
    assert.equal(new Set(after.map((n) => n.id)).size, after.length);
    for (const n of after) assert.equal(n.kids.length, ARITY[n.type]);
    assert.ok(after.some((n) => n.id === plan.focus));
  }), { numRuns: 5000 });
});

// ---------- Two trees, and comparing ----------
test("drops between two trees are well formed, and moves and swaps lose nothing", async () => {
  const bag = (t) => preorder(t).filter((n) => n.type !== "hole").map((n) => n.type + n.name).sort();
  let crossed = 0;
  await fc.assert(fc.property(small, small, fc.nat(), fc.nat(), fc.boolean(), (a, b, i, j, copy) => {
    const [A, B] = [preorder(a), preorder(b)], source = A[i % A.length], target = B[j % B.length], both = pair(a, b);
    const plan = planDrop(both, { id: source.id }, target.id, copy);
    assert.ok(plan); // never refused: neither node can be inside the other
    crossed++;
    const after = preorder(plan.tree);
    assert.equal(new Set(after.map((n) => n.id)).size, after.length);
    for (const n of after.slice(1)) assert.equal(n.kids.length, ARITY[n.type]);
    if (!copy) assert.deepEqual(bag(plan.tree), bag(both));
  }), { numRuns: 5000 });
  assert.equal(crossed, 5000);
  const swapped = planDrop(pair(V("x"), A(V("f"), V("y"))), { id: null }, 1); // nothing dragged
  assert.equal(swapped, null);
  const [p, q] = [L("x", V("x")), A(V("f"), V("y"))];
  assert.deepEqual(planDrop(pair(p, q), { id: p.id }, q.id).tree.kids.map(print), ["f y", "λx. x"]); // two roots swap
  const e = mk("hole");
  assert.deepEqual(planDrop(pair(p, e), { id: p.id }, e.id).tree.kids.map((t) => t.type), ["hole", "lam"]); // a root moves out
});

test("a tree diff contains exactly both trees, and marks nothing only when they are equal", async () => {
  const project = (list, side) => list.flatMap((u) => { const kids = project(u.kids, side); return u[side] ? [[u[side].type, u[side].name, ...kids]] : kids; });
  await fc.assert(fc.property(small, small, (a, b) => {
    const d = diffTrees(a, b), marked = overlayNodes(d).filter(differs).length;
    assert.deepEqual(project(d, "a"), [strip(a)]);
    assert.deepEqual(project(d, "b"), [strip(b)]);
    assert.equal(marked === 0, print(a) === print(b));
    assert.equal(marked, overlayNodes(diffTrees(b, a)).filter(differs).length);
  }), { numRuns: 5000 });
  const marks = (a, b) => overlayNodes(diffTrees(parse(a), parse(b))).filter(differs).length;
  assert.equal(marks("f x", "λy. f x"), 1);
  assert.equal(marks("f (g x)", "g x"), 2);
  assert.equal(marks("λx. x", "λy. x"), 1);
});

test("a text diff keeps every token in order and puts each step at one line and column", async () => {
  const space = fc.stringMatching(/^[ \n\t]{0,3}$/);
  const messy = fc.array(fc.tuple(fc.constantFrom("λ", "(", ")", ".", "x ", "yy ", "zzz "), space), { maxLength: 25 }).map((p) => p.flat().join(""));
  await fc.assert(fc.property(messy, messy, fc.integer({ min: 5, max: 60 }), (a, b, limit) => {
    const steps = diffText(a, b), out = alignText(steps, limit), where = {};
    for (const [k, text] of [["a", a], ["b", b]]) {
      const mine = steps.map((s) => s[k]).filter((t) => t && !t.implied);
      assert.deepEqual(mine.map((t) => [t.from, t.to]), scan(text).map((t) => [t.from, t.to]));
      const starts = new Map(out[k].spaces.map((s) => [s.pos, s]));
      let line = 0, col = 0; // replay what the editor draws
      where[k] = new Map();
      for (let i = 0; i < text.length; i++) {
        const s = starts.get(i);
        if (s) { assert.ok(s.breaks >= 0 && s.pad >= 0); if (s.breaks) { line += s.breaks; col = 0; } col += s.pad; }
        where[k].set(i, `${line}:${col}`);
        if (text[i] === "\n") { line++; col = 0; } else col += text[i] === "\t" ? 4 - (col % 4) : 1;
      }
    }
    const both = steps.filter((s) => s.a && s.b && !s.a.implied && !s.b.implied);
    for (const s of both) assert.equal(where.a.get(s.a.from), where.b.get(s.b.from));
    for (const s of both) if (s.same && !s.todo) assert.equal(a.slice(s.a.from, s.a.to), b.slice(s.b.from, s.b.to));
  }), { numRuns: 5000 });
  assert.ok(diffText("f(x)", " f  ( x )").every((s) => s.same)); // whitespace does not count
});

// Write a tree in a random but correct style: extra parentheses, λx y. , bare trailing lambdas, odd spacing.
// Dice that start from a seed, so that a failing case can be repeated.
const styles = fc.nat(), dice = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 * 100;
function write(t, style) {
  const flip = (percent) => style() < percent, gap = () => (flip(20) ? "\n " : flip(30) ? "  " : "");
  const go = (n, needed, optional = false) => {
    let s;
    if (!n.kids.length) s = n.name || "?";
    else if (n.type === "app") s = `${go(n.kids[0], n.kids[0].type === "lam")} ${gap()}${go(n.kids[1], n.kids[1].kids.length > 0, n.kids[1].type === "lam" && !needed)}`;
    else {
      let names = n.name || "?", body = n.kids[0];
      while (body.type === "lam" && flip(60)) { names += ` ${body.name || "?"}`; body = body.kids[0]; }
      s = `λ${gap()}${names}${gap()}.${gap()}${go(body, false)}`;
    }
    if (needed && !(optional && flip(50))) s = `(${gap()}${s})`;
    while (flip(15)) s = `(${s}${gap()})`;
    return s;
  };
  return go(t, false);
}
const styled = (t, style) => { // a bare lambda is only right in some places, so keep the texts that mean t
  for (;;) { const s = write(t, style); if (print(parse(s)) === print(t)) return s; }
};

test("tokens tied to the text are the tokens of the canonical text, and cover everything written", async () => {
  await fc.assert(fc.property(small, styles, (t, seed) => {
    const style = dice(seed);
    const text = styled(t, style), tokens = termTokens(text), canon = scan(print(t));
    assert.deepEqual(tokens.filter((x) => !x.extra).map((x) => x.key), canon.map((x) => x.key));
    assert.deepEqual(tokens.filter((x) => x.at !== null).map((x) => x.at), scan(text).map((x) => x.from));
  }), { numRuns: 10000 });
});

test("the code diff marks nothing exactly when the two texts are the same term", async () => {
  const marks = (a, b) => { const out = alignText(diffText(a, b), 40); return out.a.changed.length + out.b.changed.length; };
  let restyled = 0;
  await fc.assert(fc.property(small, small, styles, (t, u, seed) => {
    const style = dice(seed);
    const [a, b, c] = [styled(t, style), styled(t, style), styled(u, style)];
    if (a.replace(/\s/g, "") !== b.replace(/\s/g, "")) restyled++;
    assert.equal(marks(a, b), 0);
    assert.equal(marks(a, c) === 0, print(t) === print(u));
  }), { numRuns: 10000 });
  console.log(`  ${restyled} pairs were the same term in different notation`);
  for (const [a, b] of [["λx y. x", "λx. λy. x"], ["(f x) (y)", "f x y"], ["f λx. x", "f (λx. x)"], ["((x))", "x"]]) assert.equal(marks(a, b), 0, a);
  for (const [a, b] of [["f x y", "f (x y)"], ["λx. x y", "(λx. x) y"], ["λx. x", "λy. y"], ["f x", "x f"], ["λx y. x", "λx. x"]]) assert.ok(marks(a, b) > 0, a);
});

// Replace random parts of a tree, and random lambda names, with blanks.
const erase = (t, roll) => (roll() < 25 ? H() : mk(t.type, t.type === "lam" && roll() < 25 ? "" : t.name, t.kids.map((k) => erase(k, roll))));

test("blanks are never differences: an unfinished copy of a term has no mistakes", async () => {
  const marks = (a, b) => { const out = alignText(diffText(a, b), 40); return out.a.changed.length + out.b.changed.length; };
  await fc.assert(fc.property(small, styles, fc.boolean(), (t, seed, flip) => {
    const roll = dice(seed);
    const part = erase(t, roll), pairOf = (x, y) => (flip ? [y, x] : [x, y]);
    assert.equal(overlayNodes(diffTrees(...pairOf(t, part))).filter(differs).length, 0);
    assert.equal(marks(...pairOf(styled(t, roll), styled(part, roll))), 0);
  }), { numRuns: 10000 });
  assert.equal(marks("f x y", "f ? ?"), 0);
  assert.ok(marks("f x y", "g ? ?") > 0); // a real mistake beside blanks still shows
  assert.ok(marks("f (x y)", "f x ?") > 0);
  assert.equal(marks("f (λx. x)", "f (λx"), 0); // blanks that were filled in at the end count too
  assert.equal(marks("f x", ""), 0);
});

test("cutting a text short anywhere still gives a term", async () => {
  await fc.assert(fc.property(small, styles, fc.nat(), (t, seed, cut) => {
    const roll = dice(seed);
    const text = styled(t, roll), start = text.slice(0, cut % (text.length + 1));
    assert.equal(normal(start), normal(start + missing(start)));
    assert.equal(normal(normal(start)), normal(start));
  }), { numRuns: 10000 });
});

// ---------- Quizzes ----------
test("feedback says correct exactly when the answer is, and never faults a blank", async () => {
  const seen = {};
  await fc.assert(fc.property(small, small, styles, fc.boolean(), (t, u, seed, drawing) => {
    const roll = dice(seed), all = preorder(t), pick = () => all[Math.floor(roll() / 100 * all.length)];
    assert.equal(review(t, t, drawing).state, "correct");
    const part = review(erase(t, roll), t, drawing);
    assert.ok(["correct", "fine", "empty"].includes(part.state), JSON.stringify(part));
    const moved = planDrop(t, { id: pick().id }, pick().id)?.tree ?? u; // a near miss: two parts swapped
    for (const wrong of [u, moved]) {
      if (preorder(wrong).some((n) => n.type === "hole")) continue;
      const r = review(wrong, t, drawing);
      assert.equal(r.state === "correct", print(wrong) === print(t));
      if (r.state === "correct") continue;
      assert.equal(r.state, "wrong");
      assert.ok(CHECKS.some(([id]) => id === r.check) && r.hints.length >= 2 && r.hints.every((h) => h && !/undefined|null|NaN/.test(h)));
      assert.ok(!r.node || preorder(wrong).includes(r.node));
      seen[r.check] = (seen[r.check] ?? 0) + 1;
    }
  }), { numRuns: 20000 });
  assert.equal(Object.keys(seen).length, CHECKS.length, JSON.stringify(seen));
});

test("typical mistakes get the feedback they should", () => {
  const check = (given, mine) => review(parseTerm(mine), parse(given), true).check;
  assert.equal(check("f x", "f z"), "names");
  assert.equal(check("λx. x x", "λx. x"), "counts");
  assert.equal(check("f x", "x f"), "order");
  assert.equal(check("λx. x y", "(λx. x) y"), "bodies");
  assert.equal(check("(λx. x) y", "λx. x y"), "bodies");
  assert.equal(check("f x y", "f (x y)"), "grouping");
  assert.equal(check("λx. λy. λz. x z (y z)", "λx. λy. λz. x (z (y z))"), "grouping");
  assert.equal(check("f x y", "f (x ?)"), "grouping"); // caught before it is finished
  assert.equal(review(parseTerm("f ? ?"), parse("f x y"), true).state, "fine");
});

test("exercises are finished terms, and highlighted parts are where they should be", () => {
  for (const { code } of EXERCISES) assert.equal(missing(code) + (parse(code), ""), "");
  const text = "a ((f (x)) (λy z. y)) b", at = (n) => { const s = span(n); return text.slice(s.from, s.to); }, t = parseTerm(text);
  assert.equal(at(t), text);
  assert.equal(at(t.kids[0].kids[1]), "((f (x)) (λy z. y))");
  assert.equal(at(t.kids[0].kids[1].kids[1]), "(λy z. y)");
});
