# Diagrams, code and math

MarpCollab renders slides with [Marp Core](https://github.com/marp-team/marp-core) v5. Diagrams, highlighted code and formulas work in the preview, presentation mode and PDF export.

## Mermaid diagrams

A `mermaid` code fence draws a [Mermaid](https://mermaid.js.org/) diagram:

````markdown
```mermaid
graph LR
  Draft --> Review --> Publish
```
````

See the [supported diagram types](https://pele.run/examples). Use `mermaid-raw` instead of `mermaid` to show the source.

## Code

Code fences are highlighted for [these languages](https://shiki.style/languages). Add line numbers in braces to emphasize lines:

````markdown
```js {1,3-4}
const slides = load();

render(slides);
present(slides);
```
````

## Math

Write inline formulas between `$` and blocks between `$$`. MathJax is the default; set `math: katex` in the frontmatter to use KaTeX.

## Colors in custom themes

Set CSS variables on `section` to change the colors of code blocks. Diagrams follow them unless you also set `--marp-mermaid-*` variables. Marp's documentation lists [all variables](https://github.com/marp-team/marp-core/blob/main/docs/theme-authoring.md#color-definitions).

```css
section {
	--marp-shiki-foreground: #333;
	--marp-shiki-background: #eee;
	--marp-shiki-token-string: #008000;
	--marp-shiki-token-comment: #808080;
	--marp-shiki-token-keyword: #0000ff;
}
```

Themes written for Marp Core v4 style code through `.hljs` and `.hljs-*` classes. These no longer exist, so replace those rules with the variables above.
