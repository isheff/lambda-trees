// Puts the stylesheet and the script from dist/ inside the page, to make one file that works by itself.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const read = (name) => readFileSync(`dist/${name}`, "utf8");
let page = read("index.html");
for (const [tag, open, name, close] of [
  ['<link rel="stylesheet" href="app.css">', "<style>", "app.css", "</style>"],
  ['<script src="app.js"></script>', "<script>", "app.js", "</script>"],
]) {
  const code = read(name);
  if (!page.includes(tag)) throw new Error(`src/index.html no longer contains ${tag}`);
  if (/<\/(script|style)|<!--/i.test(code)) throw new Error(`${name} contains text that would end its tag early`);
  page = page.replace(tag, () => open + code + close);
}
mkdirSync("dist-single", { recursive: true });
writeFileSync("dist-single/lambda-trees.html", page);
console.log(`dist-single/lambda-trees.html  ${Math.round(Buffer.byteLength(page) / 1024)} KB`);
