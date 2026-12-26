// The exercises, and feedback on an answer. No DOM in here.
import { preorder, isBlank, isIncomplete } from "./lambda.js";

/** `about` is shown once the exercise is solved. */
export const EXERCISES = [
  { code: "f x", about: "An application has the function on the left and its argument on the right." },
  { code: "λx. x", about: "A lambda has one child: its body." },
  { code: "f x y", about: "Application groups to the left, so f x y means (f x) y." },
  { code: "f (x y)", about: "Parentheses are what make x y a single argument here." },
  { code: "λx. x y", about: "A lambda's body runs as far right as it can, so it includes the y." },
  { code: "(λx. x) y", about: "The parentheses stop the body early, so the whole lambda is applied to y." },
  { code: "λx y. x", about: "λx y. is short for two lambdas, one inside the other." },
  { code: "f (g x) y", about: "f takes g x first, and the result takes y." },
  { code: "λx. λy. x y x", about: "Grouping to the left works the same way inside a body." },
  { code: "(λx. x x) (λy. y)", about: "Here both the function and the argument are lambdas." },
  { code: "λf x. f (f x)", about: "This is the Church numeral 2: apply f twice." },
  { code: "λx. λy. λz. x z (y z)", about: "This is the S combinator: x z is applied to y z." },
  { code: "(λx. x (λy. y x)) z w", about: "The first lambda takes z, and the result takes w." },
  { code: "λf. (λx. f (x x)) (λx. f (x x))", about: "This is the Y combinator: one lambda applied to a copy of itself." },
];

/** What is checked, in order. Each is only worth looking at once the ones before it are right. */
export const CHECKS = [
  ["names", "Names used"], ["counts", "Number of each"], ["order", "Left-to-right order"],
  ["bodies", "What each lambda covers"], ["grouping", "How applications group"],
];

const isNamed = (n) => n.type === "lam" || n.type === "var";
const label = (n) => (isBlank(n) ? "*" : (n.type === "lam" ? "λ" : "") + (n.name || "?"));
/** The lambdas and variables from left to right, which is also their order in the code. */
const reading = (tree) => preorder(tree).filter((n) => isBlank(n) || isNamed(n));
const leaves = (n) => (n.kids.length ? n.kids.reduce((s, k) => s + leaves(k), 0) : 1);
const tally = (labels) => labels.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map());
const list = (names) => names.join(names.length > 2 ? ", " : " and ");

/** Whether labels can become the wanted ones, when * stands for one or more of them and λ? for any lambda. */
function canRead(have, want) {
  let ends = new Set([0]); // how much of `want` can have been read so far
  for (const l of have) {
    const next = new Set();
    for (const e of ends) {
      if (l === "*") for (let i = e + 1; i <= want.length; i++) next.add(i);
      else if (want[e] === l || (l === "λ?" && want[e]?.[0] === "λ")) next.add(e + 1);
    }
    ends = next;
  }
  return ends.has(want.length);
}
/** The first place, from the top, where two trees do not match. A blank matches anything. */
function mismatch(mine, want, parent = null) {
  if (isBlank(mine)) return null;
  if (mine.type !== want.type || (mine.name && mine.name !== want.name)) return { mine, want, parent };
  for (let i = 0; i < mine.kids.length; i++) {
    const found = mismatch(mine.kids[i], want.kids[i], { mine, want });
    if (found) return found;
  }
  return null;
}

/**
 * Feedback on `mine` as an answer that should equal `want`. `drawing` says whether the answer is a tree or code.
 * Returns { state: "empty" | "correct" | "fine" | "wrong", blanks }, and for "wrong" also { check, hints, node }:
 * hints go from vague to specific, and `node` is the part of `mine` that the last hint is about, if any.
 * Blanks are never wrong; they only make it impossible to say that something is missing.
 */
export function review(mine, want, drawing) {
  const blanks = preorder(mine).filter(isIncomplete).length;
  if (isBlank(mine)) return { state: "empty", blanks };
  const wrong = (check, hints, node = null) => ({ state: "wrong", blanks, check, hints, node });
  const [my, given] = drawing ? ["Your tree", "the code"] : ["Your code", "the tree"];

  const nameSet = (tree) => [...new Set(preorder(tree).filter(isNamed).map((n) => n.name).filter(Boolean))];
  const [myNames, names] = [nameSet(mine), nameSet(want)];
  const extra = myNames.filter((x) => !names.includes(x)), absent = blanks ? [] : names.filter((x) => !myNames.includes(x));
  if (extra.length || absent.length) return wrong("names", [
    `That can't be right yet: ${my.toLowerCase()} and ${given} don't use the same names.`,
    [extra.length && `${my} uses ${list(extra)}, but ${given} doesn't.`, absent.length && `${given[0].toUpperCase()}${given.slice(1)} uses ${list(absent)}, but yours doesn't.`].filter(Boolean).join(" "),
  ]);

  const [myReading, reads] = [reading(mine), reading(want)], [myLabels, labels] = [myReading.map(label), reads.map(label)];
  const [have, need] = [tally(myLabels), tally(labels)];
  const off = [...need.keys()].map((l) => [l, (have.get(l) ?? 0) - need.get(l)]).concat([...have.keys()].filter((l) => !need.has(l) && l !== "*" && l !== "λ?").map((l) => [l, have.get(l)]))
    .filter(([, by]) => (blanks ? by > 0 : by !== 0));
  if (off.length) {
    const by = preorder(mine).length - preorder(want).length, nodes = `${Math.abs(by)} node${Math.abs(by) > 1 ? "s" : ""}`;
    const [l, much] = off[0], what = l[0] === "λ" ? `The lambda ${l}` : `As a variable, ${l}`;
    return wrong("counts", [
      blanks ? "Something appears more often than it should."
        : by ? `${my} ${drawing ? "has" : "makes a tree with"} ${nodes} too ${by > 0 ? "many" : "few"}.`
          : "The number of nodes is right, but they aren't all the right ones.",
      `${what} appears ${much > 0 ? "too many" : "too few"} times. Count it in ${given}, then in yours.`,
    ]);
  }

  if (!canRead(myLabels, labels)) {
    const at = blanks ? -1 : myLabels.findIndex((l, i) => l !== labels[i]);
    return wrong("order", [
      "You have the right pieces, but from left to right they come in the wrong order.",
      drawing ? "The function goes on the left of an @, and its argument on the right. Reading the tree from left to right should give the names in the same order as the code."
        : "The left side of an @ is the function, and is written first. Its right side is the argument, and comes after it.",
      ...(at < 0 ? [] : [`The first one out of place is ${myLabels[at]}. It is highlighted.`]),
    ], myReading[at]);
  }

  const found = mismatch(mine, want);
  if (!found) return { state: blanks ? "fine" : "correct", blanks };

  const lams = (tree) => preorder(tree).filter((n) => n.type === "lam"), [myLams, wantLams] = [lams(mine), lams(want)];
  const at = blanks ? -1 : myLams.findIndex((n, i) => leaves(n) !== leaves(wantLams[i]));
  if (at >= 0 || (blanks && (found.mine.type === "lam") !== (found.want.type === "lam"))) {
    const node = at >= 0 ? myLams[at] : found.mine;
    return wrong("bodies", [
      "The order is right, but a lambda covers the wrong part.",
      drawing ? "A lambda's body runs as far right as it can: up to the closing parenthesis around the lambda, or to the end."
        : "In code, a lambda's body keeps going until a closing parenthesis or the end. To stop it sooner, put parentheses around the whole lambda.",
      at >= 0 ? `λ${node.name} covers too ${leaves(node) > leaves(wantLams[at]) ? "much" : "little"}. It is highlighted.` : "Look again at the highlighted part.",
    ], node);
  }
  const top = found.parent ?? found, more = leaves(top.mine.kids[0] ?? top.mine) < leaves(top.want.kids[0] ?? top.want);
  return wrong("grouping", [
    "The pieces and their order are right, but the applications are grouped differently.",
    drawing ? "Without parentheses, application groups to the left: f x y means (f x) y, so f and x are joined first, lower in the tree."
      : "Without parentheses, application groups to the left: f x y means (f x) y. An argument that is itself an application needs parentheses.",
    blanks ? "Look again at the highlighted part."
      : drawing ? `The highlighted @ needs ${more ? "more" : "less"} on its left side.` : `In the highlighted part, the function should be ${more ? "longer" : "shorter"}, and the last argument ${more ? "shorter" : "longer"}.`,
  ], top.mine);
}
