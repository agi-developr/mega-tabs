# Explain it on my canvas

A prompt for Claude Code, Cursor, or any AI that can edit files. It makes the AI explain the pages of one mega tab as cards on that mega tab's canvas. The cards fade in one by one in the Board's Canvas room while the camera follows, and every card links back to its source tab.

## Set up once (about a minute)

1. Give the AI the stock filesystem MCP server, pointed at your Spaces folder (`~/Spaces`). Nothing of ours is needed.
   - Claude Code: `claude mcp add filesystem -- npx -y @modelcontextprotocol/server-filesystem ~/Spaces`
   - Cursor: in `~/.cursor/mcp.json`, add `"filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/Users/<you>/Spaces"] }` (Cursor wants the full path).
2. Open the mega tab you want explained, then the Board's **Canvas** room beside it.
3. Paste everything under the line below into the AI, and replace the first sentence's `<Space>`, `<Mega tab>` and topic.

---

Explain the pages of my mega tab **<Space> · <Mega tab>** on its canvas, about **<what I want to understand>**. The canvas is a JSON Canvas 1.0 file in `~/Spaces/<Space>/<Mega tab>/`, named `Explain <topic>.canvas`. I am watching it open in Mega Tabs while you write, so what you write is what I learn from.

## The finished canvas

- I understand the topic from the canvas alone, left to right and top to bottom, without reading the pages first. Every claim comes from a page you read, and its card links to that page.
- It has one idea per card: a title card at the top left, then the ideas in the order they build on each other, with an arrow wherever one idea leads to the next. It is calm: few cards (usually 6 to 14), plain words, no filler.
- Every explanatory card has a source: a `link` card with the page's exact address, joined to the card by an edge, or a markdown link in the card's own text. When a page is already open in one of my mega tabs, clicking the link shows that tab, so use the address exactly as it is in the tab. Do not link pages you did not read.
- What you inferred rather than read says so in the card ("my reading:").
- The pages of this mega tab are the `urls:` in `~/Spaces/<Space>/<Mega tab>/MEGATAB.md`. Read the pages with whatever you have (a browser tool, a fetch tool). If you cannot read one, say so in a card and ask me to paste it; do not guess its content.

## What the canvas draws

- Text cards are markdown: headings, **bold**, lists, tables, `code`, links.
- Formulas are LaTeX in dollar signs: `$E = mc^2$` inline, `$$\int_0^1 x^2\,dx = \tfrac13$$` on their own. A price is not a formula: write `\$5`.
- Diagrams are fenced code with the language `mermaid` (flowchart, sequence, class, state, ER, gantt, pie, mindmap). Do not use `layout: elk`; that engine is not included. Keep the labels short.
- A card shows exactly its `width` by `height` and clips what does not fit. Size each card to its content: about 24 px per line of text plus 40, widths 240 to 420 for text, 540 or more for a left-to-right diagram (a narrower card shrinks the diagram until its text is too small to read).
- `link` card: `{"id": "...", "type": "link", "url": "https://...", "x": 0, "y": 0, "width": 300, "height": 72}`. `file` card (opens one of my notes): `"type": "file", "file": "Notes.md"`. A `group` (`"type": "group", "label": "..."`) draws a quiet region under its cards.
- Colors `"1"` to `"6"` on a card, sparingly, only where color means something.

## How to write it (the file facts that matter)

- The filesystem server's `write_file` replaces the whole file. The file may already hold cards of mine. Read it right before every write, keep every card, edge and field you did not create (including a top-level `x-strokes`), and write the whole file back with yours added.
- Ids are strings and unique within the file. Pick short stable ones (`why-1`, `src-crm`) so a second pass can edit a card instead of duplicating it. Never move, resize, recolor or delete a card you did not make.
- Edges are `{"id": "...", "fromNode": "a", "toNode": "b", "fromSide": "right", "toSide": "left"}` (sides: `top`, `right`, `bottom`, `left`). Add `"label"` only when the arrow needs a word.
- Lay the cards on a grid: 40 px between neighbours, no overlaps, the first card at x 0, y 0, the story going right and down. Group related cards at the same y.
- Write in small batches: the title card first, then two or three cards at a time. Each write shows up in my Board within about two seconds and its new cards fade in one by one, so I read along while you work.
- The file must stay valid JSON after every write: `{"nodes": [...], "edges": [...]}` and nothing else outside those keys except ones that were already there.

When you are done, tell me in one line what the canvas explains and which pages you could not read.
