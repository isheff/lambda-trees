// The text side: CodeMirror, plus \ → λ, highlighting with rainbow parentheses, and live errors.
import { minimalSetup } from "codemirror";
import { EditorView, ViewPlugin, Decoration, WidgetType } from "@codemirror/view";
import { bracketMatching } from "@codemirror/language";
import { EditorState, StateField, StateEffect, Compartment } from "@codemirror/state";
import { linter } from "@codemirror/lint";
import { parse, scan, missing } from "./lambda.js";

// Runs on every edit, so pasted text is converted too.
const backslashToLambda = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) return tr;
  const changes = [...tr.newDoc.toString().matchAll(/\\/g)].map((m) => ({ from: m.index, to: m.index + 1, insert: "λ" }));
  return changes.length ? [tr, { changes, sequential: true }] : tr;
});

/** What will be filled in at the end of an unfinished term. */
class Filler extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(o) { return o.text === this.text; }
  toDOM() { return Object.assign(document.createElement("span"), { className: "cm-filler", textContent: this.text }); }
}
function filler(text) {
  const add = missing(text);
  try { parse(text); } catch { return []; }
  return add ? [Decoration.widget({ widget: new Filler(add), side: 1 }).range(text.length)] : [];
}
const highlight = (view) => Decoration.set(scan(view.state.doc.toString()).map(({ kind, from, to, depth }) =>
  Decoration.mark({ class: kind === "paren" ? `p${depth % 4}` : `t-${kind}` }).range(from, to)).concat(filler(view.state.doc.toString())));
const highlighter = ViewPlugin.define(
  (view) => ({ decorations: highlight(view), update(u) { if (u.docChanged) this.decorations = highlight(u.view); } }),
  { decorations: (p) => p.decorations });

const errors = linter((view) => {
  const text = view.state.doc.toString();
  try { parse(text); return []; } catch (e) { return [{ from: e.from, to: e.to, severity: "error", message: e.message }]; }
}, { delay: 200 });

// ---------- Diff display: highlighted tokens, and blank space that lines the two texts up ----------
class Space extends WidgetType {
  constructor(s) { super(); Object.assign(this, s); }
  eq(o) { return o.breaks === this.breaks && o.pad === this.pad && o.gap === this.gap; }
  get lineBreaks() { return this.breaks; }
  toDOM() {
    const el = document.createElement("span"), pad = document.createElement("span");
    for (let i = 0; i < this.breaks; i++) el.append(document.createElement("br"));
    pad.className = this.gap ? "cm-pad gap" : "cm-pad";
    pad.style.width = `${this.pad}ch`;
    el.append(pad);
    return el;
  }
}
const setMarks = StateEffect.define();
const marks = StateField.define({
  create: () => Decoration.none,
  update: (old, tr) => tr.effects.reduce((_, e) => (e.is(setMarks) ? e.value : _), old.map(tr.changes)),
  provide: (f) => EditorView.decorations.from(f),
});
const wrapping = new Compartment();

/** Show one side of alignText()'s answer, or go back to normal with null. */
export function showDiff(view, side) {
  const value = !side ? Decoration.none : Decoration.set([
    ...side.spaces.map((s) => Decoration.widget({ widget: new Space(s), side: -1 }).range(s.pos)),
    ...side.todo.map((t) => Decoration.mark({ class: "t-todo" }).range(t.from, t.to)),
    ...side.changed.map((t) => Decoration.mark({ class: "t-diff" }).range(t.from, t.to)),
  ], true);
  view.dispatch({ effects: [setMarks.of(value), wrapping.reconfigure(side && !side.wrap ? [] : EditorView.lineWrapping)] });
}

const extensions = (onChange, fixed) => [
  backslashToLambda, minimalSetup, bracketMatching(), highlighter, errors, marks, wrapping.of(EditorView.lineWrapping),
  EditorView.contentAttributes.of({ "aria-label": "Lambda calculus text", autocapitalize: "off", autocorrect: "off", spellcheck: "false" }),
  EditorView.updateListener.of((u) => u.docChanged && onChange()),
  fixed ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [],
];
export function createEditor(onChange) {
  const view = new EditorView();
  /** Start again with another text, and no undo history. */
  view.reset = (doc, fixed = false) => view.setState(EditorState.create({ doc, extensions: extensions(onChange, fixed) }));
  return view;
}
