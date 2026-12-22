import type { TransitionKind } from './types';

export const RESOURCE_TRANSITIONS = ['dissolve','dipToBlack','wipe','slideLeft','slideUp','zoomIn','whipPan','flashWhite','circleIris','zoomOut'] as const satisfies readonly TransitionKind[];
export const RESOURCE_SOUNDS = ['whoosh','flashback','ding','pop','click','typing','impact','radio'] as const;
export type ReferenceToolMode = 'transition' | 'pip' | 'keyframe' | 'sound';
export type ReferenceSound = (typeof RESOURCE_SOUNDS)[number];
export interface ReferenceToolInput {
  mode: ReferenceToolMode;
  clipId?: string;
  assetId?: string;
  transition?: TransitionKind;
  shape?: 'circle' | 'rect';
  motion?: 'fade_up' | 'fade_in' | 'slide_in';
  sound?: ReferenceSound;
  duration?: number;
  size?: number;
  x?: number;
  y?: number;
  startOffset?: number;
  gain?: number;
  border?: string;
}

