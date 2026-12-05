// MT-Rest (ISA C93, third clause): the room draws only when something changed. The Canvas runs frameloop="demand".
//   wake()  : an input or a state change outside React asks for one frame (React prop changes already invalidate through r3f).
//   keep()  : called inside a frame by an animation that has not reached its goal yet: one more frame.
//   frameDt(): the dt every dt-based animation uses. The first frame after a rest would carry the whole rest as dt (a fade would snap,
//              a held key would jump, body.slow would turn on); a frame no animation asked for counts as 1/60 s.
import { invalidate } from "@react-three/fiber";

let FRAME = 0, KEPT = -1, DT = 1 / 60;
export const wake = () => invalidate();
export const keep = () => { KEPT = FRAME; invalidate(); };
/** Called once per frame, first (useFrame priority -1). */
export const clockTick = (dt: number) => { FRAME++; DT = KEPT === FRAME - 1 ? Math.min(dt, 1) : Math.min(dt, 1 / 60); };
export const frameDt = () => DT;
