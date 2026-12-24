// The diagram bundle (vendor/mermaid.js): window.MegatabsMermaid.render(source, palette) -> svg text. Loaded by the page
// the first time a card has a ```mermaid fence. `palette` is the Board's own colors (read from the page), so a diagram
// is in the same light or dark as everything around it. securityLevel "strict": mermaid sanitizes labels itself.
import mermaid from 'mermaid';

let seq = 0;

async function render(source, p) {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true, // a diagram that does not parse throws; it never paints a bomb into the page
    logLevel: 'fatal',
    theme: 'base',
    layout: 'dagre', // this version defaults to elk (a layout engine not shipped here, see build.js); dagre is the classic one
    fontFamily: p.font,
    themeVariables: {
      background: p.bg,
      fontFamily: p.font,
      fontSize: '14px',
      textColor: p.fg,
      lineColor: p.dim,
      primaryColor: p.card,
      primaryTextColor: p.fg,
      primaryBorderColor: p.dim,
      secondaryColor: p.hover,
      secondaryTextColor: p.fg,
      secondaryBorderColor: p.dim,
      tertiaryColor: p.bg,
      tertiaryTextColor: p.fg,
      tertiaryBorderColor: p.dim,
      mainBkg: p.card,
      nodeBorder: p.dim,
      clusterBkg: p.hover,
      clusterBorder: p.dim,
      titleColor: p.fg,
      edgeLabelBackground: p.card,
      noteBkgColor: p.hover,
      noteTextColor: p.fg,
      noteBorderColor: p.dim,
      actorBkg: p.card,
      actorBorder: p.dim,
      actorTextColor: p.fg,
      actorLineColor: p.dim,
      signalColor: p.dim,
      signalTextColor: p.fg,
      labelBoxBkgColor: p.card,
      labelBoxBorderColor: p.dim,
      labelTextColor: p.fg,
      loopTextColor: p.fg,
      activationBkgColor: p.hover,
    },
  });
  const { svg } = await mermaid.render(`cv-mm-${++seq}`, source);
  return svg;
}

globalThis.MegatabsMermaid = { render };
