// (keep the room quiet at rest): the start hint caption shows until the
// first input in a load (drag, move, click, wheel or key), then never again at rest.
// except in a room that holds nothing at all, where the line stays until the room holds something.
// The caption's other jobs (focus lines, make line, mode line) are not this hint and are unchanged.
export type HintEvent = "pointerdown" | "wheel" | "keydown" | "bubble:moved" | "bubble:home";
/** The next shown state of the start hint after an event: always hidden. H, Home and bubble:home no longer bring it back. */
export function hintAfter(_shown: boolean, _ev: HintEvent): boolean { return false; }
/** Whether the start line is drawn. bare: the room holds no thing and no ink. lineH: a standing line has the place. */
export function hintShown(hint: boolean, bare: boolean, lineH: number): boolean { return (hint || bare) && !lineH; }
