// MT-Join: the bubble as a page of the Mega Tabs extension (extension/bubble.html). Mounts only the bubble, so the
// bundle carries no forms data and no note text: the room tree arrives at runtime (extension/bubble-boot.js).
import { mountBubble } from "../src/bubble";
mountBubble();
