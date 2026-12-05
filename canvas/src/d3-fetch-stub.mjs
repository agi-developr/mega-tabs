// d3-fetch loads data from a URL with fetch(). Mermaid imports all of d3 and never calls these (a diagram is text in the
// card), so canvas/build.js swaps the package for this module: the same names, each refusing. The bundle then holds no
// request at all, which build.js checks.
const refuse = () => Promise.reject(new Error('this build never loads a URL'));
export const blob = refuse;
export const buffer = refuse;
export const dsv = refuse;
export const csv = refuse;
export const tsv = refuse;
export const image = refuse;
export const json = refuse;
export const text = refuse;
export const xml = refuse;
export const html = refuse;
export const svg = refuse;
