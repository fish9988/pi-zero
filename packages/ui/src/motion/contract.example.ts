import { ZCODE_MOTION_DURATION_S, ZCODE_MOTION_EASE, isReducedMotionPreferred } from "./tokens.js";

export const motionUiExampleTransition = {
  duration: isReducedMotionPreferred() ? 0 : ZCODE_MOTION_DURATION_S.fast,
  ease: ZCODE_MOTION_EASE.out,
} as const;
