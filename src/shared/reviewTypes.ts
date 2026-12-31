import type { EditorSnapshot } from '../main/state';
import type { FfmpegStatus } from '../main/engine/ffmpeg';

export interface ReviewActivityEntry {
  id: string;
  revision: number;
  timestamp: number;
  actor: string;
  command: string;
  summary: string;
  status: 'done' | 'error';
  clipId?: string;
}

export interface ReviewEnvelope {
  revision: number;
  serverTime: number;
  projectTitle: string;
  projectFileName?: string;
  snapshot: EditorSnapshot;
  activity: ReviewActivityEntry[];
  ffmpeg: FfmpegStatus;
}
