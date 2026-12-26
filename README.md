# Lambda trees

A two-way editor between lambda calculus text and its syntax tree, for two terms at once, with diffs. It is three static files with no backend.

- `dist/` is the finished website. It is all a server needs: see [Deploying](#deploying).
- `dist-single/lambda-trees.html` is the same website as one self-contained file: see [One file](#one-file).
- Everything else is what they are made from: see [Building](#building).

## Deploying

The server only has to serve flat files. There is no backend, database, server-side code or environment to set up, and Node is not needed on the server.

Upload everything in `dist/`, keeping the three files together:

```
index.html
app.css
app.js
```

`dist/` is already built. If you change anything in `src/`, [build it again](#building) before uploading.

**Copy the files**, for example:

```
rsync -av dist/ user@example.com:/var/www/lambda-trees/
```

**Point a web server at that folder.** Any of these is enough:

nginx:

```
server {
    listen 80;
    server_name lambda.example.com;
    root /var/www/lambda-trees;
    index index.html;
    include mime.types;
    add_header Cache-Control "no-cache";
}
```

Caddy:

```
lambda.example.com {
    root * /var/www/lambda-trees
    header Cache-Control "no-cache"
    file_server
}
```

Apache: put the files in the document root, or any folder under it. The usual defaults work.

Static hosts (GitHub Pages, S3 and similar): upload the contents of `dist/`, with `index.html` as the index page.

**Try it locally first**, if you like, then open http://localhost:8000:

```
python3 -m http.server 8000 --directory dist
```

Good to know:

- **Subfolders work.** All paths are relative, so `example.com/tools/lambda-trees/` is fine. Link to it with the final slash, or make sure the server redirects to it.
- **No rewrite rules are needed.** There is only one page.
- **Caching:** the file names stay the same between versions. `Cache-Control: no-cache` makes browsers check for a new version each time, so nobody gets a mix of old and new files. It does not stop them from caching.
- **File types:** `.js` must be served as JavaScript and `.css` as `text/css`. Web servers normally do this already.
- **No outside requests.** The fonts are inside `app.css`, so it also works on a private network.
- **A 404 for `favicon.ico` is harmless.** Browsers ask for one and there isn't one. Add your own if you like.
- **Content-Security-Policy:** if your server sends one, it must allow `style-src 'self' 'unsafe-inline'` (the text editor adds its own styles) and `font-src data:`.
- **It also works with no server:** open `dist/index.html` straight from disk.
- **Saved work stays in each visitor's browser**, under the site's address. It is never sent to the server, and it does not follow if the site moves to another domain. Two copies on the same domain share it.

## Building

`dist/` and `dist-single/` are generated. Don't edit them by hand, because the next build overwrites them. Edit `src/` and build again:

```
npm ci                 # once: installs the exact library versions in package-lock.json
npm run build          # writes dist/
npm run build:single   # writes dist/, and dist-single/lambda-trees.html
npm test               # optional: checks the logic in src/ (takes under a minute)
```

This needs Node 22.12 or newer, on the machine that builds and not on the server. On Windows, use WSL or Git Bash, because the build uses `cp`.

`npm run build` does three things:

1. **Peggy** turns the grammar into a parser: `src/lambda.peggy` becomes `src/parser.gen.js`.
2. **esbuild** starts at `src/main.jsx`, follows its imports, and packs everything it finds into one script and one stylesheet.
3. `src/index.html` is copied as it is.

| In `dist/` | Made from |
|---|---|
| `index.html` | `src/index.html`, unchanged. It loads the other two. |
| `app.js` | `src/main.jsx`, the other `.js` files in `src/`, and the libraries they use from `node_modules/` |
| `app.css` | `src/style.css`, with the fonts from `node_modules/@fontsource/` embedded in it |

### One file

`npm run build:single` does all of that, then runs `single.js`, which puts `app.css` and `app.js` inside `index.html`. The result, `dist-single/lambda-trees.html`, needs nothing else: no server, no internet connection, and no other files. Open it from disk, email it, or put it on a server under any name.

For a website, `dist/` is usually better. The two behave the same, but a browser can keep the script and fonts from `dist/` while checking for changes, and a strict Content-Security-Policy would block the single file's script, which would need `script-src 'unsafe-inline'`.

Work is saved by the browser under the file's address, so moving or renaming the file can make saved work seem to disappear. Some browsers may not save it at all for a file opened from disk.

## The other files

Source, in `src/`:

- `index.html`: the page's shell. The rest is drawn by the script.
- `main.jsx`: the page, the tree editor, the dividers and the quiz screens (Preact, d3-hierarchy, d3-zoom, d3-drag)
- `editor.js`: the text editor and its highlighting (CodeMirror)
- `lambda.js`: `parse`, `print` and the operations on trees
- `lambda.peggy`: the grammar
- `parser.gen.js`: generated from the grammar by `npm run build` and `npm test`. Don't edit it.
- `diff.js`: comparing two trees, and two texts (jsdiff does the token matching)
- `quiz.js`: the exercises, and the feedback on an answer
- `style.css`: all the styling

Around it:

- `test/lambda.test.js`: the tests. They cover everything in `src/` except the parts that draw the page. Not part of `dist/`.
- `single.js`: makes the one-file version from `dist/`
- `package.json`: the libraries used, and the `build`, `build:single` and `test` commands
- `package-lock.json`: the exact version of each library, so that a build can be repeated
- `node_modules/`: the libraries themselves, downloaded by `npm ci`. Not included here, and safe to delete.

If you keep this in Git, commit everything except `node_modules/`. Committing `dist/` and `dist-single/` too is up to you: it saves building on the way to a server.

## Syntax

- `λx. M`, or `\x. M`. A lambda's body extends as far right as possible.
- `M N` is application, left-associative. `f λx. x` is accepted and means `f (λx. x)`.
- `λx y. M` is accepted and means `λx. λy. M`.
- `?` is a blank: a part that is not finished yet. `λ?. M` is a lambda with no name yet, and binds nothing.
- Unfinished text is completed at its end only: `f (λx` means `f (λx. ?)`. The added part is shown faintly, and not inserted.
- A name is any run of characters other than whitespace and `λ \ ( ) . ?`. Separate names with whitespace: `xy` is one name.

## Colours

Free variables are orange with a dotted underline, in the text and in the tree. Bound variables are plain. The text side works on unfinished text too.

## Comparing

- **Code:** notation does not count when both texts are terms: whitespace, extra parentheses, `λx y.` for `λx. λy.`, and `f λx. x` for `f (λx. x)`. So nothing is marked exactly when the two are the same term. Different variable names are different, bound or not. If either text does not parse, only whitespace is ignored. Blank space is displayed (never inserted into the text) so that matching tokens share a line and column, and both texts wrap at the same places.
- **Trees:** both trees are laid out as one overlay, so matching nodes sit at the same spot. A dashed outline marks where only the other tree has a node. The overlay has the fewest missing nodes and changed names, where a missing node's other children count as missing too. A subtree that moved shows as missing in one place and extra in another. Trees whose sizes multiply to more than a million are not compared.

In both, a blank matches whatever is opposite it: that is shaded pale red and counted as left to do, not as a difference.

Both diffs stay on while you edit. The two trees share one undo history, because a drag can change both.

## Quizzes

"Code to tree" gives you code and asks for the tree; "Tree to code" is the other way round. Of the two boxes left over, one gives feedback, and the other can show your own answer in the other notation. Neither ever shows the right answer.

Checks run in order, and the first that fails is reported: names used, number of each, left-to-right order, what each lambda covers, how applications group. "More help" goes from saying what kind of mistake it is, to the rule, to where it is. Blanks are never mistakes. "Use my own" unlocks the question box, to practise on any term.

The exercises are a list at the top of `src/quiz.js`.

## The round trip

Write `->` for text to tree (`parse`) and `<-` for tree to text (`print`), composed left to right.

1. `<-;->` is the identity on trees.
2. So `->;<-;->;<-` = `->;(<-;->);<-` = `->;<-`, literally, for any text that parses.

Both laws cover blanks. An unnamed variable node counts as an empty node, and `<-` turns it into one.

Law 1 is what `test/lambda.test.js` checks: on every tree of up to 7 nodes over two names, and on random trees with arbitrary Unicode names. Law 2 is also checked directly, on random messy text and on every string of up to 7 symbols from `λ . ( ) space x ?`.
These are tests, not a machine-checked proof.

`->;<-` normalises whitespace, removes redundant parentheses, expands `λx y.`, and writes out what was missing at the end.

The `->` arrow refuses, and jumps to the problem, when the text has a mistake other than ending too soon. Terms nested thousands of levels deep are refused too, because the parser is recursive.
