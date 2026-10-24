/**
 * Hoja de estilos de las páginas exportadas (HTML y PDF). Va dentro de cada
 * archivo, sin nada externo: se ve igual sin conexión. Parecida a la de las
 * exportaciones de Notion; el HTML respeta el modo oscuro del sistema y el
 * PDF siempre sale en claro.
 */
export const EXPORT_CSS = `
:root {
  --text: #2f2e2b;
  --dim: #787774;
  --faint: #a5a29c;
  --bg: #ffffff;
  --soft: #f7f6f3;
  --border: #e6e4df;
  --accent: #6d5bd0;
  --code-bg: #f7f6f3;
  --mark: rgba(255, 212, 0, 0.35);
  --hl-keyword: #a626a4;
  --hl-string: #50a14f;
  --hl-number: #b76b01;
  --hl-comment: #a0a1a7;
  --hl-title: #4078f2;
  --hl-type: #c18401;
  --hl-attr: #986801;
  --hl-tag: #e45649;
}
@media screen and (prefers-color-scheme: dark) {
  :root {
    --text: #e6e4df;
    --dim: #a5a29c;
    --faint: #6f6c66;
    --bg: #191919;
    --soft: #222221;
    --border: #34332f;
    --accent: #a597f5;
    --code-bg: #222221;
    --mark: rgba(255, 212, 0, 0.25);
    --hl-keyword: #c792ea;
    --hl-string: #a5d6a7;
    --hl-number: #f78c6c;
    --hl-comment: #7f8496;
    --hl-title: #82aaff;
    --hl-type: #ffcb6b;
    --hl-attr: #ffcb6b;
    --hl-tag: #f07178;
  }
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 16px/1.6 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", "Noto Sans", Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.page { max-width: 760px; margin: 0 auto; padding: 0 48px 96px; }
.page + .page { break-before: page; }
.cover { height: 220px; margin: 0 -48px; background: var(--soft) center / cover no-repeat; }
.cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
header { padding-top: 72px; }
.cover + header { padding-top: 0; margin-top: -36px; }
.page-icon { font-size: 64px; line-height: 1; height: 72px; display: flex; align-items: flex-end; margin-bottom: 12px; }
.page-icon svg, .page-icon img { width: 64px; height: 64px; }
.page-icon img { object-fit: contain; border-radius: 6px; }
.page-title { font-size: 40px; line-height: 1.2; font-weight: 700; margin: 0 0 16px; letter-spacing: -0.01em; }
table.properties { border: none; margin: 0 0 24px; font-size: 14px; width: 100%; }
table.properties th, table.properties td { border: none; padding: 4px 0; vertical-align: top; background: none; text-align: left; }
table.properties th { width: 180px; color: var(--dim); font-weight: 400; padding-right: 12px; }
.page-body > :first-child { margin-top: 8px; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.6em 0 0.4em; font-weight: 650; }
h1 { font-size: 1.875em; } h2 { font-size: 1.5em; } h3 { font-size: 1.25em; } h4 { font-size: 1.1em; }
h5, h6 { font-size: 1em; }
p { margin: 0.35em 0; }
a { color: inherit; text-decoration: underline; text-decoration-color: var(--faint); text-underline-offset: 2px; }
a:hover { text-decoration-color: currentColor; }
.link-missing { color: var(--dim); }
strong { font-weight: 650; }
mark { background: var(--mark); color: inherit; border-radius: 2px; padding: 0 1px; }
hr { border: none; border-top: 1px solid var(--border); margin: 1.5em 0; }
ul, ol { padding-left: 1.6em; margin: 0.3em 0; }
li { margin: 0.15em 0; }
li > p { margin: 0; }
ul[data-type="taskList"] { list-style: none; padding-left: 0.2em; }
li[data-type="taskItem"] { display: flex; gap: 8px; align-items: flex-start; }
li[data-type="taskItem"] > label { flex: none; padding-top: 0.2em; }
li[data-type="taskItem"] > label input { width: 15px; height: 15px; margin: 0; accent-color: var(--accent); pointer-events: none; }
li[data-type="taskItem"] > div { flex: 1; min-width: 0; }
li[data-checked="true"] > div { color: var(--dim); text-decoration: line-through; }
blockquote { margin: 0.6em 0; padding: 0 0 0 14px; border-left: 3px solid currentColor; }
code { font-family: ui-monospace, "SFMono-Regular", "JetBrains Mono", Menlo, Consolas, monospace; font-size: 0.86em; background: var(--code-bg); color: #eb5757; border-radius: 4px; padding: 0.15em 0.35em; }
figure { margin: 0.8em 0; }
figure.code { background: var(--code-bg); border-radius: 6px; overflow: hidden; break-inside: avoid; }
figure.code figcaption { font: 12px/1 ui-monospace, Menlo, Consolas, monospace; color: var(--dim); padding: 10px 16px 0; text-transform: none; }
figure.code pre { margin: 0; padding: 12px 16px 14px; overflow-x: auto; }
figure.code code { background: none; color: inherit; padding: 0; font-size: 13.5px; line-height: 1.55; white-space: pre; }
figure.code.wrap code { white-space: pre-wrap; word-break: break-word; }
.hljs-keyword, .hljs-selector-tag, .hljs-built_in, .hljs-literal, .hljs-operator { color: var(--hl-keyword); }
.hljs-string, .hljs-regexp, .hljs-symbol, .hljs-template-string, .hljs-addition { color: var(--hl-string); }
.hljs-number, .hljs-variable.constant_ { color: var(--hl-number); }
.hljs-comment, .hljs-quote, .hljs-meta { color: var(--hl-comment); font-style: italic; }
.hljs-title, .hljs-title.function_, .hljs-section, .hljs-name { color: var(--hl-title); }
.hljs-type, .hljs-title.class_, .hljs-class .hljs-title { color: var(--hl-type); }
.hljs-attr, .hljs-attribute, .hljs-property, .hljs-params, .hljs-variable { color: var(--hl-attr); }
.hljs-tag, .hljs-selector-class, .hljs-selector-id, .hljs-deletion { color: var(--hl-tag); }
.hljs-emphasis { font-style: italic; } .hljs-strong { font-weight: 700; }
span.image { display: block; text-align: center; margin: 0.6em 0; }
img { max-width: 100%; height: auto; border-radius: 4px; }
span.image .caption { display: block; color: var(--dim); font-size: 14px; margin-top: 4px; }
audio, video { width: 100%; margin: 0.6em 0; }
.diagram { text-align: center; margin: 1em 0; break-inside: avoid; }
.diagram svg { max-width: 100%; height: auto; }
.math-block { margin: 0.8em 0; overflow-x: auto; text-align: center; }
math[display="block"] { margin: 0.4em auto; }
table { border-collapse: collapse; margin: 0.8em 0; font-size: 14px; width: auto; max-width: 100%; }
th, td { border: 1px solid var(--border); padding: 6px 10px; text-align: left; vertical-align: top; }
th { background: var(--soft); font-weight: 600; }
td > p, th > p { margin: 0; }
.table-wrap { overflow-x: auto; }
.callout { display: flex; gap: 10px; padding: 14px 16px 14px 12px; margin: 0.7em 0; border-radius: 6px; background: color-mix(in srgb, var(--c, #787774) 9%, var(--bg)); border: 1px solid color-mix(in srgb, var(--c, #787774) 22%, transparent); break-inside: avoid; }
.callout-icon { flex: none; width: 22px; height: 22px; color: var(--c); display: grid; place-items: center; padding-top: 2px; }
.callout-icon svg { width: 18px; height: 18px; }
.callout-icon.is-emoji { font-size: 19px; line-height: 1; padding-top: 0; }
.callout-icon .link-to-page-icon { width: auto; height: auto; font-size: inherit; }
.callout-content { flex: 1; min-width: 0; }
.callout-title { font-weight: 650; color: var(--c); margin-bottom: 2px; }
.callout-content > :first-child { margin-top: 0; }
.callout-content > :last-child { margin-bottom: 0; }
.callout.blank { background: none; border: none; padding: 0; }
details { margin: 0.4em 0; }
details > summary { cursor: pointer; font-weight: 650; font-size: 1.05em; list-style-position: outside; margin-left: 1.1em; }
details > .indented { margin-left: 0.45em; padding-left: 1.2em; border-left: 2px solid var(--border); }
.columns { display: flex; gap: 24px; margin: 0.6em 0; }
.columns > .column { flex: 1; min-width: 0; }
.tag { color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); border-radius: 4px; padding: 0 5px; font-size: 0.92em; }
sup.footnote { font-size: 0.75em; color: var(--accent); }
.footnote-def { font-size: 14px; color: var(--dim); }
a.link-to-page, a.file { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
a.link-to-page svg, a.file svg { width: 18px; height: 18px; flex: none; color: var(--dim); }
a.link-to-page img { width: 18px; height: 18px; object-fit: contain; }
.link-to-page-icon { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; font-size: 15px; }
.subpages { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--border); }
.subpages h2 { font-size: 1.1em; color: var(--dim); margin: 0 0 8px; }
.subpages ul { list-style: none; padding: 0; }
.subpages li { margin: 4px 0; }
.query { margin: 0.8em 0; }
.query-title { font-size: 13px; color: var(--dim); margin-bottom: 4px; }
.pdf-file { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 6px; }
@media print {
  body { font-size: 14px; }
  .page { max-width: none; padding: 0; }
  .cover { margin: 0 0 0; height: 180px; border-radius: 6px; }
  header { padding-top: 8px; }
  .cover + header { margin-top: 12px; }
  .page-title { font-size: 34px; }
  a { text-decoration-color: var(--faint); }
  figure.code code { white-space: pre-wrap; word-break: break-word; }
  pre, table, img, .callout, .diagram, li { break-inside: avoid; }
  h1, h2, h3, h4 { break-after: avoid; }
  details > summary { list-style: none; margin-left: 0; }
}
`
