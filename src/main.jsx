import "./style.css";
import { render } from "preact";
import { isolateHistory } from "@codemirror/commands";
import { hierarchy, tree as treeLayout } from "d3-hierarchy";
import { zoom, zoomIdentity } from "d3-zoom";
import { drag } from "d3-drag";
import { select } from "d3-selection";
import { createEditor, showDiff } from "./editor.js";
import { parse, print, missing, settle, parseTerm, span, freeIds, fresh, hole, pair, cleanName, preorder, find, replace, isIncomplete, setType, wrap, planDrop } from "./lambda.js";
import { EXERCISES, CHECKS, review } from "./quiz.js";
import { diffTrees, only, status, differs, blanks, overlayNodes, diffText, alignText } from "./diff.js";

// ---------- State ----------
const KEY = "lambda-trees";
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* start fresh */ }
// The opening example: the S combinator as a drawing exercise, with a wrong answer that groups to the right. Change EXAMPLE when you change START, to show it once
// to people who already have terms saved; undo gives them theirs back.
const EXAMPLE = "exercise";
const START = { texts: ["λx. λy. λz. x z (y z)", ""], trees: ["?", "λx. λy. λz. x (z (y z))"] };
const texts0 = START.texts.map((s, i) => (saved.texts ?? [saved.text])[i] ?? s); // `text` and `tree` are from the one-term version
let trees = pair(...START.trees.map((s, i) => { const t = (saved.trees ?? [saved.tree])[i]; return t ? fresh(t) : parse(s); }));
let past = [], future = [], typingIn = null; // one history for both trees, since a drag can change both
let dragging = null; // { item, x, y, plan, targetId }
let active = 0; // the side last worked in
let mode = "free"; // or a quiz: "draw" (code to tree) or "write" (tree to code)
let check = null, peek = null; // in a quiz: the last feedback, and the answer that is shown in the other notation
// `own` is on while using a question of the user's own, which is kept in `question`: text, or a tree.
const fresher = () => ({ at: 0, solved: [], answers: {}, own: false, question: null });
const quizzes = { draw: fresher(), write: fresher(), ...saved.quizzes };
let free = null; // the free play terms, while in a quiz
const diff = { code: false, trees: false, ...saved.diff };
const split = { x: 0.4, y: 0.5, ...(typeof saved.split === "number" ? { x: saved.split } : saved.split) };

function setTrees(next, { focus, typing = null } = {}) {
  if (!typing || typing !== typingIn) past.push(trees); // one undo step per run of typing in a node
  typingIn = typing;
  future = [];
  trees = next;
  update();
  if (focus) focusNode(focus);
}
const edit = (n, next, focus = next.id) => setTrees(replace(trees, new Map([[n.id, next]])), { focus });
const setRoot = (i, tree) => setTrees(pair(...trees.kids.map((t, j) => (i === j ? tree : t))));
function timeTravel(from, to) {
  if (!from.length) return;
  to.push(trees);
  trees = from.pop();
  typingIn = null;
  if (mode === "write") peek = null; // the tree it showed may have changed back too
  update();
}
const undo = () => timeTravel(past, future), redo = () => timeTravel(future, past);

const comparing = (what) => mode === "free" && diff[what];

/** Remember the last answer, for work that need not be redone while dragging. */
const memo = (f, args, value) => (...now) => {
  if (!args || now.some((x, i) => x !== args[i])) value = f(...(args = now));
  return value;
};

// ---------- The arrows ----------
const getText = (i) => sides[i].editor.state.doc.toString();

function textToTree(i) {
  const { editor } = sides[i];
  try {
    setRoot(i, parse(getText(i)));
    fit(i);
  } catch (e) {
    editor.dispatch({ selection: { anchor: e.from, head: e.to }, scrollIntoView: true });
    editor.focus();
  }
}
function treeToText(i) {
  const { editor } = sides[i], text = print(trees.kids[i]), settled = settle(trees.kids[i]);
  // An unnamed variable is written ? and so comes back as an empty node. Show it as one already.
  if (preorder(trees.kids[i]).some((n) => n.type === "var" && !n.name)) setRoot(i, settled);
  if (text !== getText(i)) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, annotations: isolateHistory.of("full") });
}

// ---------- Layout ----------
const ROW = 80, HEIGHT = 44;
const nameWidth = (s) => 6 + 11 * Math.max(1, [...s].reduce((w, c) => w + (c < "\u0400" ? 1 : 1.8), 0));
const widthOf = (n) => (n ? { hole: 126, app: 48, var: 30 + nameWidth(n.name), lam: 44 + nameWidth(n.name) }[n.type] : 0);
const overlayWidth = (u) => Math.max(widthOf(u.a), widthOf(u.b));
const compareTrees = memo(diffTrees);

/** Place an overlay (see diff.js). Its top level hangs from an invisible root. */
function place(overlay) {
  const root = treeLayout().nodeSize([1, ROW])
    .separation((p, q) => (overlayWidth(p.data) + overlayWidth(q.data)) / 2 + 26)(hierarchy({ kids: overlay }, (u) => u.kids));
  return root.descendants().slice(1).map((d) => ({ u: d.data, x: d.x, y: d.y - ROW, w: overlayWidth(d.data) }));
}
const placeBoth = memo(place);
const placeOne = [memo((t) => place([only(t, "a")])), memo((t) => place([only(t, "b")]))];
/** Everything drawn on one side. While comparing, both sides share one layout, so matching nodes line up. */
function placed(i) {
  const overlay = comparing("trees") && compareTrees(...trees.kids);
  return overlay ? placeBoth(overlay) : placeOne[i](trees.kids[i]);
}

// ---------- Pan and zoom ----------
const px = (v) => `${v}px`;
const worldStyle = ({ view: v }) => ({ transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})`, "--k": v.k });

function makeSide(i) {
  const side = { view: zoomIdentity, fitted: false, width: 0 };
  side.editor = createEditor(() => update());
  side.editor.reset(texts0[i]);
  side.zoomer = zoom().scaleExtent([0.03, 2.5])
    .filter((e) => e.type === "wheel" || (!e.button && !e.target.closest(".node")))
    .on("zoom", (e) => {
      side.view = e.transform;
      side.fitted = false;
      const { style } = side.pane.querySelector(".world"), next = worldStyle(side);
      style.transform = next.transform;
      style.setProperty("--k", next["--k"]);
      const other = sides[1 - i];
      if (comparing("trees") && String(other.view) !== String(side.view)) select(other.pane).call(other.zoomer.transform, side.view);
    });
  // When the pane changes size, fit again, or keep the same centre if the user has moved the view.
  const resized = new ResizeObserver(([{ contentRect: { width } }]) => {
    const dx = (width - side.width) / 2 / side.view.k;
    side.width = width;
    if (side.fitted) fit(i); else if (!comparing("trees") || i === 0) select(side.pane).call(side.zoomer.translateBy, dx, 0);
    lineUpCode();
  });
  side.mountEditor = (el) => el && el.append(side.editor.dom);
  side.mountPane = (el) => {
    if (!el) return;
    side.pane = el;
    resized.disconnect();
    select(el).call(side.zoomer).on("dblclick.zoom", null);
    resized.observe(el);
  };
  side.editor.scrollDOM.addEventListener("scroll", ({ target: from }) => {
    const to = sides[1 - i].editor.scrollDOM;
    if (comparing("code")) { to.scrollTop = from.scrollTop; to.scrollLeft = from.scrollLeft; }
  });
  return side;
}
const sides = [makeSide(0), makeSide(1)];

function fit(i) {
  if (!sides[i].pane?.isConnected) return;
  const nodes = placed(i), group = comparing("trees") ? sides : [sides[i]];
  const left = Math.min(...nodes.map((d) => d.x - d.w / 2)), right = Math.max(...nodes.map((d) => d.x + d.w / 2));
  const height = Math.max(...nodes.map((d) => d.y)) + HEIGHT, top = 46; // room for the root's toolbar
  const k = Math.max(0.03, Math.min(1.1, ...group.flatMap(({ pane: p }) => [(p.clientWidth - 24) / (right - left), (p.clientHeight - top - 10) / height])));
  for (const s of group) select(s.pane).call(s.zoomer.transform, zoomIdentity.translate((s.pane.clientWidth - k * (left + right)) / 2, top).scale(k));
  for (const s of group) s.fitted = true;
}
/** Pan just enough to bring a node (and its toolbar) into sight. */
function reveal(el) {
  const { pane, zoomer, view } = sides.find((s) => s.pane?.contains(el));
  const p = pane.getBoundingClientRect(), r = el.getBoundingClientRect(), t = (el.querySelector(".tools") ?? el).getBoundingClientRect();
  const need = (lo, hi, min, max) => (lo < min ? min - lo : hi > max ? max - hi : 0);
  const dx = need(Math.min(r.left, t.left), Math.max(r.right, t.right), p.left + 8, p.right - 8), dy = need(Math.min(r.top, t.top), r.bottom, p.top + 4, p.bottom - 8);
  if (dx || dy) select(pane).call(zoomer.translateBy, dx / view.k, dy / view.k);
}
function focusNode(id) {
  const el = document.querySelector(`[data-id="${id}"]`);
  (el?.querySelector("input") ?? el)?.focus({ preventScroll: true });
}

// ---------- Comparing ----------
const compareCode = memo(diffText);
let restarts = 0; // counts editor resets, which also remove what was shown
const mark = memo((_, steps, limit, from, to) => {
  const both = steps ? alignText(steps, limit) : { b: from < to ? { spaces: [], todo: [], changed: [{ from, to }], wrap: true } : null };
  showDiff(sides[0].editor, both.a);
  showDiff(sides[1].editor, both.b);
});
function lineUpCode() {
  const { scrollDOM, defaultCharacterWidth } = sides[0].editor;
  const steps = comparing("code") ? compareCode(getText(0), getText(1)) : null;
  const at = mode === "write" && pointed() ? span(pointed()) : {};
  mark(restarts, steps, steps && Math.floor((scrollDOM.clientWidth - 32) / defaultCharacterWidth), at.from, Math.min(at.to, getText(1).length));
}
function toggleDiff(what) {
  diff[what] = !diff[what];
  update();
  if (what === "trees") { fit(0); fit(1); }
}
function verdict(n, thing, left) {
  const found = n ? `${n} ${thing}${n > 1 ? "s differ" : " differs"}` : `No differences${left ? " so far" : ""}`;
  return found + (left ? `, ${left} blank${left > 1 ? "s" : ""} left` : "");
}
function codeVerdict() {
  const steps = compareCode(getText(0), getText(1));
  if (!steps) return "Too long to compare";
  const n = steps.filter((s) => !s.same).length;
  let left = 0;
  try { left = blanks(parse(getText(0)), parse(getText(1))); } catch { /* not a term */ }
  return n || left || steps.every((s) => s.a && s.b && !s.a.implied && !s.b.implied) ? verdict(n, "token", left) : "Same term, written differently";
}
function treeVerdict() {
  const overlay = compareTrees(...trees.kids);
  return overlay ? verdict(overlayNodes(overlay).filter(differs).length, "node", blanks(...trees.kids)) : "Too big to compare";
}

// ---------- Quizzes ----------
const drawing = () => mode === "draw";
const answer = () => (drawing() ? trees.kids[1] : getText(1));
const question = () => (drawing() ? getText(0) : trees.kids[0]);
/** The number of the exercise, or "own". */
const slot = ({ own, at } = quizzes[mode]) => (own ? "own" : at);
const current = () => check?.answer === answer() && check.question === question(); // false once either has changed since the check
/** The part of the answer to highlight, once the last hint is showing. */
const pointed = () => (check && current() && check.level === check.hints?.length ? check.node : null);

function reset(i, text, fixed) {
  restarts++;
  sides[i].editor.reset(text, fixed);
}
function show() {
  check = peek = typingIn = null;
  past = [];
  future = [];
  active = 1;
  update();
  fit(0);
  fit(1);
}
function openExercise(at, own = false) {
  const quiz = quizzes[mode];
  Object.assign(quiz, { at, own });
  const mine = quiz.answers[slot()], asked = own ? quiz.question : EXERCISES[at].code;
  reset(0, drawing() ? asked ?? "" : "", !own || !drawing());
  reset(1, drawing() ? "" : mine ?? "", drawing());
  trees = drawing() ? pair(hole(), mine ? fresh(mine) : hole()) : pair(!own ? parse(asked) : asked ? fresh(asked) : hole(), hole());
  show();
}
function setMode(next) {
  if (next === mode) return;
  if (mode === "free") free = { texts: [getText(0), getText(1)], trees };
  mode = next;
  if (mode !== "free") return openExercise(quizzes[mode].at, quizzes[mode].own);
  free.texts.forEach((text, i) => reset(i, text));
  trees = free.trees;
  show();
}
function checkAnswer() {
  const quiz = quizzes[mode];
  let result, asked = null;
  try { asked = drawing() ? parse(getText(0)) : trees.kids[0]; } catch { /* not a term */ }
  if (!asked || blanks(asked)) result = { state: "unasked" };
  else try {
    result = review(drawing() ? trees.kids[1] : parseTerm(getText(1)), asked, drawing());
  } catch {
    let message;
    try { parse(getText(1)); } catch (e) { message = e.message; }
    result = { state: "unreadable", message };
  }
  // Making the same kind of mistake again keeps the hints that were already asked for.
  const level = result.check && result.check === check?.check ? Math.min(check.level, result.hints.length) : 1;
  check = { ...result, answer: answer(), question: question(), level };
  if (result.state === "correct" && !quiz.own && !quiz.solved.includes(quiz.at)) quiz.solved.push(quiz.at);
  update();
}
function moreHelp() {
  check.level++;
  update();
}
/** Show the answer in the other notation, until it changes. */
function peekAtAnswer() {
  if (drawing()) reset(1, print(trees.kids[1]), true);
  else {
    try { trees = pair(trees.kids[0], parse(getText(1))); } catch { return checkAnswer(); }
  }
  peek = answer();
  update();
  fit(1);
}

// ---------- The movable dividers ----------
// `split` holds the left and top shares. The grid's minimum sizes limit how far they can really go.
const AXES = { x: ["offsetWidth", "offsetLeft", "clientX"], y: ["offsetHeight", "offsetTop", "clientY"] };
const crossing = () => document.querySelector(".cross");
const gridTemplate = () => {
  const [x, y] = [split.x, split.y].map((v) => 100 * Math.min(0.99, Math.max(0.01, v)));
  return `minmax(150px, ${y}fr) auto minmax(150px, ${100 - y}fr) / minmax(130px, ${x}fr) auto minmax(200px, ${100 - x}fr)`;
};
function setSplit(next) {
  Object.assign(split, next);
  update();
  const cross = crossing();
  for (const [axis, [size, start]] of Object.entries(AXES)) split[axis] = cross[start] / (cross.offsetParent[size] - cross[size]); // the limited position
  save();
}
let grab = {};
const pointer = (event) => event.sourceEvent.touches?.[0] ?? event.sourceEvent;
const dividerDrag = drag().container(() => document.body).filter((e) => !e.button && !e.target.closest("button"))
  .on("start", function (event) {
    grab = {};
    for (const axis of this.dataset.axes) grab[axis] = pointer(event)[AXES[axis][2]] - crossing()[AXES[axis][1]];
  })
  .on("drag", (event) => setSplit(Object.fromEntries(Object.entries(grab).map(([axis, offset]) => {
    const [size, , at] = AXES[axis], cross = crossing();
    return [axis, (pointer(event)[at] - offset) / (cross.offsetParent[size] - cross[size])];
  }))));
const mountDivider = (el) => el && select(el).call(dividerDrag);

function Divider({ axes, class: name, children }) {
  const reset = (e) => e.target.closest("button") || setSplit(Object.fromEntries([...axes].map((a) => [a, a === "x" ? 0.4 : 0.5])));
  return <div class={`bar ${name}`} data-axes={axes} ref={mountDivider} onDblClick={reset}>{children}</div>;
}
function Grip({ axis }) {
  const [less, more] = axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  const onKeyDown = (e) => {
    const step = e.key === less ? -0.03 : e.key === more ? 0.03 : 0;
    if (step) { e.preventDefault(); setSplit({ [axis]: split[axis] + step }); }
  };
  return <div class="grip" role="separator" tabIndex={0} aria-label={axis === "x" ? "Resize text and trees" : "Resize top and bottom"}
    aria-orientation={axis === "x" ? "vertical" : "horizontal"} aria-valuenow={Math.round(split[axis] * 100)}
    title="Drag to resize. Double-click to reset." onKeyDown={onKeyDown} />;
}

// ---------- Drag and drop ----------
function dragMoved(event) {
  const e = event.sourceEvent, { clientX: x, clientY: y } = pointer(event);
  if (!dragging.on && Math.hypot(x - dragging.x0, y - dragging.y0) < 5) return;
  const targetId = Number(document.elementFromPoint(x, y)?.closest(".pane:not(.fixed) .node")?.dataset.id);
  const plan = targetId ? planDrop(trees, dragging.item, targetId, e.altKey || e.ctrlKey) : null;
  dragging = { ...dragging, on: true, x, y, plan, targetId };
  update();
}
const nodeDrag = drag().container(() => document.body).clickDistance(4)
  .filter((e) => !e.button && !!e.target.closest(".chip, .pane:not(.fixed) .node:not(.hole)") && !e.target.closest(".tools"))
  .on("start", (event) => {
    const p = pointer(event), el = event.sourceEvent.target.closest(".chip, .node");
    dragging = { item: el.dataset.type ? { type: el.dataset.type } : { id: Number(el.dataset.id) }, x0: p.clientX, y0: p.clientY };
  })
  .on("drag", dragMoved)
  .on("end", () => {
    const plan = dragging.plan;
    dragging = null;
    if (plan) setTrees(plan.tree, { focus: plan.focus }); else update();
  });
const mountMain = (el) => el && select(el).call(nodeDrag);

// ---------- View ----------
/** A box with a text cursor: "a name goes here". A letter would look like a variable with that name. */
const NameBox = () => <svg class="name-box" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="19" height="16" rx="3" /><path d="M12 8v8M10 8h4M10 16h4" /></svg>;
const TYPES = [["var", NameBox, "Variable"], ["lam", () => "λ", "Lambda"], ["app", () => "@", "Application"]];

function onNodeKey(e, n, tree) {
  if (e.target.closest("button") || e.ctrlKey || e.metaKey || e.altKey) return;
  const act = (f) => { e.preventDefault(); f(); };
  if (e.key === "Enter") return act(() => {
    const all = preorder(tree), i = all.findIndex((m) => m.id === n.id);
    const next = [...all.slice(i + 1), ...all.slice(0, i)].find(isIncomplete);
    if (next) focusNode(next.id);
  });
  if (n.type !== "hole") {
    if ((e.key === "Backspace" || e.key === "Delete") && !n.name) act(() => edit(n, hole()));
  } else if (e.key === "\\" || e.key === "λ") act(() => edit(n, setType(n, "lam")));
  else if (e.key === "@") act(() => chooseApp(n));
  else if (e.key.length === 1 && cleanName(e.key)) act(() => edit(n, { ...setType(n, "var"), name: e.key }));
}
const chooseApp = (n) => { const a = setType(n, "app"); edit(n, a, (a.kids.find(isIncomplete) ?? a).id); };
const choose = (n, type) => (type === "app" ? chooseApp(n) : edit(n, setType(n, type)));

function Node({ n, tree, x, y, free, mark, fixed }) {
  const onInput = (e) => {
    const name = (e.currentTarget.value = cleanName(e.currentTarget.value));
    if (name !== n.name) setTrees(replace(trees, new Map([[n.id, { ...n, name }]])), { typing: n.id });
  };
  const state = dragging?.on ? (dragging.plan && dragging.targetId === n.id ? " over" : dragging.item.id === n.id ? " moving" : "") : "";
  const wrapIn = (type) => { const w = wrap(n, type); edit(n, w, type === "app" ? w.kids[1].id : w.id); };
  const pick = TYPES.map(([type, Glyph, label]) => (
    <button key={type} class={`c-${type}`} title={label} aria-label={label} aria-pressed={n.type === type}
      onClick={() => n.type !== type && choose(n, type)}><Glyph /></button>));
  const label = { hole: "Empty node", app: "Application", var: `${free ? "Free" : "Bound"} variable ${n.name}`, lam: `Lambda ${n.name}` }[n.type];
  const w = widthOf(n);
  return (
    <div class={`node ${n.type} c-${n.type}${free ? " free" : ""}${mark ? ` ${mark}` : ""}${state}`} data-id={n.id} role="group" aria-label={label}
      tabIndex={!fixed && (n.type === "hole" || n.type === "app") ? 0 : undefined} style={{ left: px(x - w / 2), top: px(y), width: px(w) }}
      onKeyDown={(e) => fixed || onNodeKey(e, n, tree)} onFocusIn={(e) => e.target.closest("button") || reveal(e.currentTarget)}>
      {n.type === "hole" ? (fixed ? "?" : pick) : <>
        {n.type === "app" ? "@" : <>{n.type === "lam" && "λ"}
          <input value={n.name} placeholder="?" readOnly={fixed} tabIndex={fixed ? -1 : undefined} onInput={onInput} style={{ width: px(nameWidth(n.name)) }}
            aria-label={n.type === "lam" ? "Lambda's variable name" : "Variable name"} autocapitalize="off" autocomplete="off" spellcheck={false} /></>}
        {!fixed && <div class="tools"><div>
          {pick}<i />
          <button title="Put a new lambda above this node" onClick={() => wrapIn("lam")}><small>wrap</small> λ</button>
          <button title="Put a new application above this node" onClick={() => wrapIn("app")}><small>wrap</small> @</button><i />
          <button title="Delete this node and everything below it" aria-label="Delete" onClick={() => edit(n, hole())}>✕</button>
        </div></div>}
      </>}
    </div>);
}

function Tree({ i, fixed }) {
  const tree = trees.kids[i], me = i ? "b" : "a", all = placed(i), free = freeIds(tree);
  const mine = all.filter((d) => d.u[me]), at = new Map(mine.map((d) => [d.u[me].id, d]));
  const compared = comparing("trees") && compareTrees(...trees.kids), point = drawing() && pointed();
  return (
    <div class="world" style={worldStyle(sides[i])}>
      <svg width="1" height="1" aria-hidden="true">
        {all.filter((d) => !d.u[me] && !d.u.todo).map((d, j) => <rect key={`gap${j}`} x={d.x - d.w / 2} y={d.y} width={d.w} height={HEIGHT} rx="10" />)}
        {mine.flatMap((s) => s.u[me].kids.map((k) => { const t = at.get(k.id); return <path key={k.id} d={`M${s.x},${s.y + HEIGHT / 2}L${t.x},${t.y + HEIGHT / 2}`} />; }))}
      </svg>
      {mine.map(({ u, x, y }) => <Node key={u[me].id} n={u[me]} tree={tree} x={x} y={y} free={free.has(u[me].id)} fixed={fixed} mark={compared ? status(u) : point === u[me] ? "changed" : ""} />)}
    </div>);
}

function Ghost() {
  const { item, x, y, plan } = dragging;
  const Glyph = item.type && TYPES.find((t) => t[0] === item.type)[1];
  return <div class="ghost" style={{ left: px(x + 14), top: px(y + 14) }}>{Glyph ? <Glyph /> : print(find(trees, item.id))}<small>{plan?.label ?? "Drop on a node"}</small></div>;
}
/** What is wrong with a text, if anything. */
function textError(i) {
  try { parse(getText(i)); return null; } catch (e) { return e.message; }
}
function TextBox({ i, children }) {
  const error = textError(i);
  return <section aria-label={`Text, ${i ? "bottom" : "top"}`}>
    <div class="editor" ref={sides[i].mountEditor} />
    <footer class={error ? "bad" : ""}><p>{error ?? (missing(getText(i)) ? "Unfinished. The faint part at the end is filled in for you." : children)}</p></footer>
  </section>;
}
function TreeBox({ i, fixed, children }) {
  const gaps = blanks(trees.kids[i]);
  return <section aria-label={`Tree, ${i ? "bottom" : "top"}`} onFocusIn={() => { active = i; }}>
    <div class={fixed ? "pane fixed" : "pane"} ref={sides[i].mountPane}><Tree i={i} fixed={fixed} /></div>
    <footer>
      <p>{gaps && !fixed ? <>{gaps} blank{gaps > 1 && "s"} left, written <span class="t-blank">?</span> in the text.</> : children}</p>
      <button onClick={() => fit(i)}>Fit</button>
      {!fixed && <button onClick={() => { setRoot(i, hole()); fit(i); }}>Clear</button>}
    </footer>
  </section>;
}
function Arrows({ i }) {
  const where = i ? "bottom" : "top", same = !textError(i) && print(parse(getText(i))) === print(trees.kids[i]);
  const agree = same ? "The text and the tree are the same term" : "The text and the tree differ";
  return <>
    <button onClick={() => textToTree(i)} title="Turn the text into a tree" aria-label={`Turn the ${where} text into a tree`}><svg viewBox="0 0 24 24"><path d="M3 12h18M14 5l7 7-7 7" /></svg></button>
    <span class="same" role="img" title={agree} aria-label={agree}>{same ? "≡" : "≢"}</span>
    <button onClick={() => treeToText(i)} title="Turn the tree into text" aria-label={`Turn the ${where} tree into text`}><svg viewBox="0 0 24 24"><path d="M21 12H3M10 5l-7 7 7 7" /></svg></button>
  </>;
}
/** The pieces to build trees from, and undo. */
function Kit() {
  const fillNext = (type) => {
    const next = (mode === "free" ? [active, 1 - active] : [drawing() ? 1 : 0]).flatMap((i) => preorder(trees.kids[i])).find((n) => n.type === "hole");
    if (next) choose(next, type);
  };
  return <div class="kit">
    {TYPES.map(([type, Glyph, label]) => <button key={type} class={`chip c-${type}`} data-type={type}
      title={`${label}: drag onto a node, or click to fill the next empty one`} aria-label={`Add ${label.toLowerCase()}`}
      onClick={() => fillNext(type)}><Glyph /></button>)}
    <button disabled={!past.length} title="Undo the last change to a tree" onClick={undo}>Undo</button>
    <button disabled={!future.length} title="Redo the last change to a tree" onClick={redo}>Redo</button>
  </div>;
}

function Feedback() {
  const quiz = quizzes[mode], about = quiz.own ? `Your ${drawing() ? "tree matches the code" : "code matches the tree"}.` : EXERCISES[quiz.at].about, thing = drawing() ? "tree" : "code";
  const left = check?.blanks ? ` ${check.blanks} blank${check.blanks > 1 ? "s" : ""} left.` : "";
  const failed = CHECKS.findIndex(([id]) => id === check?.check), last = quiz.own || quiz.at === EXERCISES.length - 1;
  const headline = !check ? (quiz.own ? `Make a question in the top ${drawing() ? "left" : "right"}, answer it, then check it here.` : `${drawing() ? "Draw the code as a tree" : "Write the tree as code"}, then check it here.`)
    : { empty: "There's nothing to check yet.", unasked: "The question isn't finished yet.", unreadable: "This code can't be read yet.", correct: "Correct!", fine: `Nothing wrong so far.${left}`, wrong: "Not right yet." }[check.state];
  return <section class="feedback" aria-label="Feedback">
    <div class={check && !current() ? "old" : ""} aria-live="polite">
      <h2 class={check?.state}>{headline}</h2>
      {!check && <p>You can check an unfinished answer too. Blanks don't count as mistakes.</p>}
      {check?.state === "unasked" && <p>{drawing() ? "The code at the top left" : "The tree at the top right"} needs to be complete, with no blanks or mistakes, before an answer can be checked.</p>}
      {check?.state === "unreadable" && <p>{check.message}.</p>}
      {check?.state === "correct" && <p>{about}</p>}
      {(check?.state === "wrong" || check?.state === "fine") && <ul>
        {CHECKS.map(([id, text], i) => { const mark = failed < 0 || i < failed ? "yes" : i === failed ? "no" : "later"; return <li key={id} class={mark}><b aria-label={{ yes: "Right:", no: "Wrong:", later: "Not checked yet:" }[mark]}>{{ yes: "✓", no: "✕", later: "·" }[mark]}</b> {text}</li>; })}
      </ul>}
      {check?.hints?.slice(0, check.level).map((h) => <p key={h}>{h}</p>)}
    </div>
    <footer>
      <button class="main" onClick={checkAnswer} disabled={!!check && current()}>{check && !current() ? "Check again" : `Check my ${thing}`}</button>
      {check?.hints && current() && check.level < check.hints.length && <button onClick={moreHelp}>More help</button>}
      {check?.state === "correct" && current() && !last && <button onClick={() => openExercise(quiz.at + 1)}>Next exercise</button>}
    </footer>
  </section>;
}
function Peek() {
  if (peek !== null && peek === answer()) return drawing() ? <TextBox key="text1" i={1}>This is the tree you drew, as code.</TextBox> : <TreeBox key="tree1" i={1} fixed>This is the code you wrote, as a tree.</TreeBox>;
  return <section class="peek"><div>
    <p>{drawing() ? "Stuck? See how your own tree reads as code, and compare it with the question." : "Stuck? See your own code drawn as a tree, and compare it with the question."}</p>
    <button onClick={peekAtAnswer}>{drawing() ? "Show my tree as code" : "Show my code as a tree"}</button>
  </div></section>;
}
function QuizNav() {
  const { at, solved, own } = quizzes[mode];
  if (own) return <><span>Your own question</span><button class="diff" onClick={() => openExercise(at)}>Back to exercises</button></>;
  return <>
    <button disabled={!at} onClick={() => openExercise(at - 1)}>Previous</button>
    <span>Exercise {at + 1} of {EXERCISES.length}{solved.includes(at) && " ✓"}<br />{solved.length} solved</span>
    <button disabled={at === EXERCISES.length - 1} onClick={() => openExercise(at + 1)}>Next</button>
    <button class="diff" onClick={() => openExercise(at, true)}>Use my own</button>
  </>;
}

const DOWN_RIGHT = "M5 5l14 14M19 8v11H8", DOWN_LEFT = "M19 5L5 19M5 8v11h11";
const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
const MODES = [["free", "Free play"], ["draw", "Code to tree", DOWN_RIGHT], ["write", "Tree to code", DOWN_LEFT]];

function App() {
  const quiz = mode !== "free", own = quiz && quizzes[mode].own;
  const [topLeft, topRight, bottomLeft, bottomRight] = {
    free: () => [
      <TextBox key="text0" i={0}>Type \ for λ. λx y. x is short for λx. λy. x.</TextBox>,
      <TreeBox key="tree0" i={0}>Drag a node onto another to swap them. Hold Alt to copy.</TreeBox>,
      <TextBox key="text1" i={1}><span class="t-free">Free variables</span> look like this. <span class="t-blank">?</span> is a blank.</TextBox>,
      <TreeBox key="tree1" i={1}>Dragging works between the two trees too.</TreeBox>],
    draw: () => [<TextBox key="text0" i={0}>{own ? "Type your own code here. \\ makes a λ." : "Draw this code as a tree, at the bottom right."}</TextBox>, <Feedback key="feedback" />, <Peek key="peek" />,
      <TreeBox key="tree1" i={1}>Drag a node onto another to swap them.</TreeBox>],
    write: () => [<Feedback key="feedback" />, <TreeBox key="tree0" i={0} fixed={!own}>{own ? "This is your own tree. Write it as code, at the bottom left." : "Write this tree as code, at the bottom left."}</TreeBox>,
      <TextBox key="text1" i={1}>Type \ for λ. Extra parentheses don't matter.</TextBox>, <Peek key="peek" />],
  }[mode]();
  return <>
    <nav aria-label="Mode">{MODES.map(([id, name, d]) => <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>{d && <Icon d={d} />}{name}</button>)}</nav>
    <main ref={mountMain} style={{ gridTemplate: gridTemplate() }} onKeyDown={onUndoKey}>
      {topLeft}
      <Divider key="v0" axes="x" class="vbar"><Grip axis="x" />{!quiz && <Arrows i={0} />}</Divider>
      {topRight}
      <Divider key="h0" axes="y" class="hbar">
        <Grip axis="y" />
        {quiz ? <QuizNav /> : <>
          <button class="diff" aria-pressed={diff.code} onClick={() => toggleDiff("code")}>Diff code</button>
          {diff.code && <span role="status">{codeVerdict()}</span>}
        </>}
      </Divider>
      <Divider key="cross" axes="xy" class={quiz ? "cross way" : "cross"}><Icon d={{ draw: DOWN_RIGHT, write: DOWN_LEFT }[mode] ?? "M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"} /></Divider>
      <Divider key="h1" axes="y" class="hbar">
        {!quiz && <button class="diff" aria-pressed={diff.trees} onClick={() => toggleDiff("trees")}>Diff trees</button>}
        {!quiz && diff.trees && <span role="status">{treeVerdict()}</span>}
        {(mode !== "write" || own) && <Kit />}
      </Divider>
      {bottomLeft}
      <Divider key="v1" axes="x" class="vbar">{!quiz && <Arrows i={1} />}</Divider>
      {bottomRight}
      {dragging?.on && <Ghost />}
    </main>
  </>;
}
function onUndoKey(e) {
  const key = e.key.toLowerCase();
  if (!(e.ctrlKey || e.metaKey) || (key !== "z" && key !== "y") || e.target.closest(".cm-editor")) return; // the text has its own undo
  e.preventDefault();
  key === "y" || e.shiftKey ? redo() : undo();
}

function update() {
  render(<App />, document.getElementById("app"));
  document.body.classList.toggle("dragging", !!dragging?.on);
  lineUpCode();
  save();
}
function save() {
  if (mode !== "free") {
    quizzes[mode].answers[slot()] = answer();
    if (quizzes[mode].own) quizzes[mode].question = question();
  }
  const { texts, trees: both } = mode === "free" ? { texts: [getText(0), getText(1)], trees } : free;
  try { localStorage.setItem(KEY, JSON.stringify({ texts, trees: both.kids, split, diff, example: EXAMPLE, mode, quizzes })); } catch { /* private mode */ }
}
update();
if (saved.example !== EXAMPLE && (saved.texts || saved.text)) {
  START.texts.forEach((insert, i) => sides[i].editor.dispatch({ changes: { from: 0, to: getText(i).length, insert } }));
  diff.code = diff.trees = false;
  setTrees(pair(...START.trees.map(parse)));
}
fit(0);
fit(1);
if (saved.mode in quizzes) setMode(saved.mode);
document.fonts?.ready.then(() => { for (const s of sides) s.editor.requestMeasure(); setTimeout(update, 100); });
