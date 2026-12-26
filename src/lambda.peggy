// Lambda calculus. Application is left-associative; a lambda body extends as far right as possible.
{{
  const node = (type, name, ...kids) => ({ type, name, kids });
  // Where things were written, for comparing texts: a node has `at` (its name), `parens` (the pairs
  // around it, innermost first), and a lambda has `lam` and `dot` if it is not sharing them, as in λx y.
}}

Start = _ @Term _

Term = Lambda / Application

Lambda = lam:At [λ\\] _ names:(@Bound _)+ dot:At "." _ body:Term
  {
    const last = names.length - 1;
    return names.reduceRight((b, x, i) =>
      ({ ...node("lam", x.name, b), at: x.at, lam: i === 0 ? lam : null, dot: i === last ? dot : null }), body);
  }
Bound = at:At name:(Name / "?" { return ""; }) { return { name, at }; } // λ?. is a lambda with no name yet
At = "" { return offset(); }

// The last argument may be a bare lambda: f x λy. y
Application = head:Atom args:(_ @Atom)* last:(_ @Lambda)?
  { return (last ? [...args, last] : args).reduce((f, a) => node("app", "", f, a), head); }

Atom = Variable / Blank / open:At "(" _ t:Term _ close:At ")"
  { (t.parens ??= []).push([open, close]); return t; }

Blank = "?" { return { ...node("hole", ""), at: offset() }; }

Variable = x:Name { return { ...node("var", x), at: offset() }; }

// A name is any run of characters that is not whitespace or one of  λ \ ( ) . ?
// The whitespace class is exactly JavaScript's \s (the tests check this).
Name "a name" = $[^λ\\().? \t\n\r\v\f\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+

_ "whitespace" = [ \t\n\r\v\f\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*
