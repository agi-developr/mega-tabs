// mermaid's "elk" layout engine (elkjs, EPL-2.0 OR GPL-3.0-or-later) is a lazy chunk used only by a diagram that asks for
// `layout: elk`. Neither license is on the list this extension ships under, so canvas/build.js swaps that chunk for this
// module: a diagram that asks for it is not drawn (the card shows its source and says why); every other layout (dagre,
// the default) is untouched.
export const render = () => Promise.reject(new Error('the elk layout is not part of this build'));
