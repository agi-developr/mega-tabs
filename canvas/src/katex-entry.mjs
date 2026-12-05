// The formula bundle (vendor/katex.js): window.MegatabsKatex.render(tex, display) -> html. Loaded by the page the first
// time a card has a formula. Limits keep one hostile or runaway formula from freezing the page.
import katex from 'katex';

const render = (tex, display) =>
  katex.renderToString(String(tex), {
    displayMode: !!display,
    throwOnError: false, // a formula that does not parse shows its source, never an exception
    errorColor: 'currentColor',
    strict: 'ignore',
    trust: false, // no \href, \url, \includegraphics, \htmlClass: the formula can only draw
    maxExpand: 1000,
    maxSize: 40,
    output: 'htmlAndMathml',
  });

globalThis.MegatabsKatex = { render, version: katex.version };
