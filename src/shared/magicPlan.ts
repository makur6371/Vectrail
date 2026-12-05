import { clipName, cloneProject, sanitizeProject } from './project';
import { ActionHistoryEntry, Clip, ColorGrade, Project, TransitionKind } from './types';

export type MagicStepKind =
  | 'remove'
  | 'place'
  | 'move'
  | 'trim'
  | 'grade'
  | 'transition'
  | 'zoom'
  | 'title'
  | 'audio'
  | 'captions'
  | 'sequence';

export interface MagicActor {
  id: string;
  name: string;
  color: string;
}

export interface MagicChoreoStep {
  id: string;
  kind: MagicStepKind;
  actor: MagicActor;
  clipId?: string;
  assetId?: string;
  trackId?: string;
  time: number;
  duration: number;
  label: string;
  detail?: string;
  scaleTarget?: number;
  grade?: ColorGrade;
  transitionKind?: TransitionKind;
  snapTimes?: number[];
  cutTime?: number;
  startMs: number;
  endMs: number;
}

export interface MagicChoreography {
  before: Project;
  after: Project;
  actors: MagicActor[];
  steps: MagicChoreoStep[];
  totalDurationMs: number;
}

const AGENT_COLORS: Record<string, string> = {
  Claude: '#D97757',
  Codex: '#10A37F',
  ChatGPT: '#10A37F',
  'Vectrail AI': '#FF6B35',
  User: '#EAECEF',
  'Cloud AI': '#FF6B35',
  Local: '#EAECEF',
  Cutter: '#58A6FF',
  Color: '#F5A623',
  Sound: '#30D158',
  Titles: '#BF5AF2',
  Motion: '#FF375F',
};

export function colorFor(name: string, fallbackIdx = 0): string {
  if (AGENT_COLORS[name]) return AGENT_COLORS[name];
  const palette = ['#58A6FF', '#F5A623', '#30D158', '#BF5AF2', '#FF6B35'];
  return palette[fallbackIdx % palette.length];
}

function gradeChanged(a?: ColorGrade, b?: ColorGrade): boolean {
  return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
}

function transitionChanged(a?: Clip['transitionIn'], b?: Clip['transitionIn']): boolean {
  return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
}

function zoomChanged(a?: Clip['transform'], b?: Clip['transform']): boolean {
  return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
}

function formatZoomDetail(t?: Clip['transform']): { label: string; detail?: string; scaleTarget?: number } {
  if (!t) return { label: 'Framing zoom' };
  const kfLast = t.keyframes?.[t.keyframes.length - 1];
  const sc = kfLast?.scale ?? t.scale ?? 1;
  if (t.keyframes?.length) {
    return {
      label: `Zoom ${sc.toFixed(2)}x`,
      detail: `${t.keyframes.length} keyframes`,
      scaleTarget: sc,
    };
  }
  if (t.cornerRadius) {
    return {
      label: `PiP ${sc.toFixed(2)}x`,
      detail: `Radius ${Math.round(t.cornerRadius * 100)}%`,
      scaleTarget: sc,
    };
  }
  return {
    label: `Scale ${sc.toFixed(2)}x`,
    scaleTarget: sc,
  };
}

function audioChanged(a: Clip, b: Clip): boolean {
  return (
    (a.gainDB ?? 0) !== (b.gainDB ?? 0) ||
    (a.fadeIn ?? 0) !== (b.fadeIn ?? 0) ||
    (a.fadeOut ?? 0) !== (b.fadeOut ?? 0)
  );
}

/**
 * Diffs a before/after project pair into animated swarm cursor steps, splitting
 * larger edits across specialized actors (Cutter, Color, Sound, Titles) just
 * like Editroom's MagicShow choreographer.
 */
export function buildMagicPlan(before: Project, after: Project, worker: string): MagicChoreography {
  const beforeMap = new Map(before.clips.map((c) => [c.id, c]));
  const afterMap = new Map(after.clips.map((c) => [c.id, c]));
  const primary: MagicActor = { id: 'primary', name: worker || 'Local', color: colorFor(worker || 'Local') };
  const cutter: MagicActor = { id: 'cutter', name: 'Cutter', color: colorFor('Cutter') };
  const colorActor: MagicActor = { id: 'color', name: 'Color', color: colorFor('Color') };
  const soundActor: MagicActor = { id: 'sound', name: 'Sound', color: colorFor('Sound') };
  const titlesActor: MagicActor = { id: 'titles', name: 'Titles', color: colorFor('Titles') };
  const motionActor: MagicActor = { id: 'motion', name: 'Motion', color: colorFor('Motion') };

  const rawSteps: Array<Omit<MagicChoreoStep, 'startMs' | 'endMs'>> = [];

  const removedClips = before.clips.filter((c) => !afterMap.has(c.id)).sort((a, b) => a.start - b.start);
  for (const oldClip of removedClips) {
    rawSteps.push({
      id: `rm-${oldClip.id}`,
      kind: 'remove',
      actor: removedClips.length >= 2 ? cutter : primary,
      clipId: oldClip.id,
      assetId: oldClip.assetID,
      trackId: oldClip.trackID,
      time: oldClip.start,
      duration: oldClip.duration,
      label: `Removing ${clipName(before, oldClip)}`,
    });
  }

  const addedSorted = after.clips
    .filter((c) => !beforeMap.has(c.id))
    .sort((a, b) => a.start - b.start);

  let placeCounter = 0;
  for (const nextClip of addedSorted) {
    if (nextClip.kind === 'text') {
      rawSteps.push({
        id: `title-${nextClip.id}`,
        kind: 'title',
        actor: addedSorted.length >= 3 ? titlesActor : primary,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start,
        duration: nextClip.duration,
        label: nextClip.text?.string ? `Title "${nextClip.text.string.slice(0, 18)}"` : 'Adding title',
        snapTimes: [nextClip.start],
      });
      continue;
    }

    if (nextClip.kind === 'audio') {
      rawSteps.push({
        id: `audio-${nextClip.id}`,
        kind: 'audio',
        actor: addedSorted.length >= 3 ? soundActor : primary,
        clipId: nextClip.id,
        assetId: nextClip.assetID,
        trackId: nextClip.trackID,
        time: nextClip.start,
        duration: nextClip.duration,
        label: `Scoring ${clipName(after, nextClip)}`,
        snapTimes: [nextClip.start, nextClip.start + nextClip.duration],
      });
      continue;
    }

    const actor = addedSorted.length >= 4 && placeCounter % 2 === 1 ? cutter : primary;
    placeCounter++;
    rawSteps.push({
      id: `place-${nextClip.id}`,
      kind: 'place',
      actor,
      clipId: nextClip.id,
      assetId: nextClip.assetID,
      trackId: nextClip.trackID,
      time: nextClip.start,
      duration: nextClip.duration,
      label: `Placing ${clipName(after, nextClip)}`,
      snapTimes: [nextClip.start, nextClip.start + nextClip.duration],
    });

    if (nextClip.grade) {
      rawSteps.push({
        id: `grade-${nextClip.id}`,
        kind: 'grade',
        actor: addedSorted.length >= 3 ? colorActor : primary,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start + nextClip.duration * 0.5,
        duration: nextClip.duration,
        label: nextClip.grade.look ? `Look: ${nextClip.grade.look}` : 'Color grade',
        grade: nextClip.grade,
      });
    }
    if (nextClip.transitionIn) {
      rawSteps.push({
        id: `trans-${nextClip.id}`,
        kind: 'transition',
        actor: cutter,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start,
        duration: nextClip.transitionIn.duration,
        label: nextClip.transitionIn.kind,
        transitionKind: nextClip.transitionIn.kind,
      });
    }
    if (nextClip.transform && (Math.abs((nextClip.transform.scale ?? 1) - 1) > 0.01 || nextClip.transform.keyframes?.length || nextClip.transform.cornerRadius)) {
      const zd = formatZoomDetail(nextClip.transform);
      rawSteps.push({
        id: `zoom-${nextClip.id}`,
        kind: 'zoom',
        actor: motionActor,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start + nextClip.duration * 0.5,
        duration: nextClip.duration,
        label: zd.label,
        detail: zd.detail,
        scaleTarget: zd.scaleTarget,
      });
    }
  }

  for (const nextClip of after.clips) {
    const prevClip = beforeMap.get(nextClip.id);
    if (!prevClip) continue;
    if (Math.abs(prevClip.start - nextClip.start) > 1e-3 || prevClip.trackID !== nextClip.trackID) {
      rawSteps.push({
        id: `move-${nextClip.id}`,
        kind: 'move',
        actor: primary,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start,
        duration: nextClip.duration,
        label: `Moving ${clipName(after, nextClip)}`,
        snapTimes: [nextClip.start],
      });
    }
    if (
      Math.abs(prevClip.duration - nextClip.duration) > 1e-3 ||
      Math.abs((prevClip.sourceStart ?? 0) - (nextClip.sourceStart ?? 0)) > 1e-3 ||
      (prevClip.speed ?? 1) !== (nextClip.speed ?? 1)
    ) {
      rawSteps.push({
        id: `trim-${nextClip.id}`,
        kind: 'trim',
        actor: cutter,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start + nextClip.duration,
        duration: nextClip.duration,
        label: `Trimming ${clipName(after, nextClip)}`,
        cutTime: nextClip.start + nextClip.duration,
      });
    }
    if (gradeChanged(prevClip.grade, nextClip.grade) && nextClip.grade) {
      rawSteps.push({
        id: `grade-${nextClip.id}`,
        kind: 'grade',
        actor: colorActor,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start + nextClip.duration * 0.5,
        duration: nextClip.duration,
        label: nextClip.grade.look ? `Look: ${nextClip.grade.look}` : 'Grading shot',
        grade: nextClip.grade,
      });
    }
    if (transitionChanged(prevClip.transitionIn, nextClip.transitionIn) && nextClip.transitionIn) {
      rawSteps.push({
        id: `trans-${nextClip.id}`,
        kind: 'transition',
        actor: cutter,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start,
        duration: nextClip.transitionIn.duration,
        label: nextClip.transitionIn.kind,
        transitionKind: nextClip.transitionIn.kind,
      });
    }
    if (zoomChanged(prevClip.transform, nextClip.transform)) {
      const zd = formatZoomDetail(nextClip.transform);
      rawSteps.push({
        id: `zoom-${nextClip.id}`,
        kind: 'zoom',
        actor: motionActor,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start + nextClip.duration * 0.5,
        duration: nextClip.duration,
        label: zd.label,
        detail: zd.detail,
        scaleTarget: zd.scaleTarget,
      });
    }
    if (audioChanged(prevClip, nextClip)) {
      rawSteps.push({
        id: `aud-${nextClip.id}`,
        kind: 'audio',
        actor: soundActor,
        clipId: nextClip.id,
        trackId: nextClip.trackID,
        time: nextClip.start + nextClip.duration * 0.5,
        duration: nextClip.duration,
        label: 'Balancing audio',
      });
    }
  }

  if (before.width !== after.width || before.height !== after.height) {
    rawSteps.unshift({
      id: 'sequence-size',
      kind: 'sequence',
      actor: primary,
      time: 0,
      duration: 0,
      label: `Frame ${after.width}x${after.height}`,
    });
  }

  if (JSON.stringify(before.captions ?? null) !== JSON.stringify(after.captions ?? null)) {
    rawSteps.push({
      id: 'captions',
      kind: 'captions',
      actor: titlesActor,
      time: 0,
      duration: 0,
      label: 'Styling captions',
    });
  }

  const count = Math.max(1, rawSteps.length);
  const targetTotalMs = count <= 3 ? Math.max(1400, count * 680) : Math.min(6800, 1400 + count * 340);
  const stepSpanMs = Math.max(420, Math.min(920, targetTotalMs / count));
  const staggerMs = count <= 2 ? stepSpanMs * 0.88 : (targetTotalMs - stepSpanMs) / Math.max(1, count - 1);

  const actorTrackEnd = new Map<string, number>();
  const steps: MagicChoreoStep[] = rawSteps.map((s, idx) => {
    const prevEnd = actorTrackEnd.get(s.actor.id) ?? 0;
    const startMs = Math.max(idx * staggerMs, prevEnd * 0.72);
    const dur =
      s.kind === 'grade'
        ? Math.max(stepSpanMs, 780)
        : s.kind === 'transition'
        ? Math.max(stepSpanMs, 720)
        : stepSpanMs;
    const endMs = startMs + dur;
    actorTrackEnd.set(s.actor.id, endMs);
    return { ...s, startMs, endMs };
  });

  const actorsMap = new Map<string, MagicActor>();
  for (const s of steps) actorsMap.set(s.actor.id, s.actor);
  const maxEnd = steps.reduce((acc, s) => Math.max(acc, s.endMs), 900);

  return {
    before: cloneProject(before),
    after: cloneProject(after),
    actors: [...actorsMap.values()],
    steps,
    totalDurationMs: maxEnd + 460,
  };
}

/**
 * Builds a high-density multi-actor Action Replay choreography from a recorded batch
 * of ActionHistoryEntry items plus the before/after project states.
 */
export function buildReplayPlan(
  before: Project,
  after: Project,
  entries: ActionHistoryEntry[],
  speed = 1
): MagicChoreography {
  const spd = Math.max(0.5, Math.min(4, speed || 1));
  const primaryLabel = entries.find((e) => e.role !== 'User')?.actor || entries[0]?.actor || 'Vectrail AI';
  const base = buildMagicPlan(before, after, primaryLabel);

  // Enrich matched steps with human-readable action entry metadata when available
  const enrichedRaw: MagicChoreoStep[] = base.steps.map((s) => {
    const match = entries.find(
      (e) =>
        (s.clipId && e.clipID === s.clipId) ||
        (s.kind === 'grade' && e.role === 'Color') ||
        (s.kind === 'zoom' && (e.role === 'Motion' || e.toolName === 'set_zoom' || e.toolName === 'set_transform')) ||
        (s.kind === 'captions' && e.toolName === 'set_captions')
    );
    if (!match) return { ...s };
    return {
      ...s,
      label: s.label.startsWith('Scale') || s.label.startsWith('Zoom') || s.label.startsWith('Look:') ? s.label : match.label,
      detail: s.detail ?? match.detail,
    };
  });

  // Pack dense overlapping swarm timings scaled by speed
  const count = Math.max(1, enrichedRaw.length);
  const targetTotalMs = (count <= 4 ? Math.max(1600, count * 640) : Math.min(8200, 1800 + count * 280)) / spd;
  const stepSpanMs = Math.max(300, Math.min(880, (targetTotalMs / Math.max(1, Math.min(count, 6))) * 0.85));
  const staggerMs = count <= 1 ? 0 : Math.max(120, (targetTotalMs - stepSpanMs) / (count - 1));

  const actorEnd = new Map<string, number>();
  const steps: MagicChoreoStep[] = enrichedRaw.map((s, idx) => {
    const prev = actorEnd.get(s.actor.id) ?? 0;
    const startMs = Math.max(idx * staggerMs, prev * 0.62);
    const dur =
      s.kind === 'grade' || s.kind === 'zoom'
        ? Math.max(stepSpanMs, 640 / spd)
        : stepSpanMs;
    const endMs = startMs + dur;
    actorEnd.set(s.actor.id, endMs);
    return { ...s, startMs, endMs };
  });

  const actorsMap = new Map<string, MagicActor>();
  for (const s of steps) actorsMap.set(s.actor.id, s.actor);
  const maxEnd = steps.reduce((acc, s) => Math.max(acc, s.endMs), 800 / spd);

  return {
    before: base.before,
    after: base.after,
    actors: [...actorsMap.values()],
    steps,
    totalDurationMs: maxEnd + Math.round(420 / spd),
  };
}

/**
 * Progressively applies a completed choreographic step onto a working project clone
 * so clips/grades/transitions land live as each AI cursor finishes its action.
 */
export function applyMagicStep(working: Project, step: MagicChoreoStep, target: Project): Project {
  const next = cloneProject(working);
  const targetClip = step.clipId ? target.clips.find((c) => c.id === step.clipId) : undefined;

  if (step.kind === 'sequence') {
    next.width = target.width;
    next.height = target.height;
    next.fps = target.fps;
    next.videoTracks = target.videoTracks.map((t) => ({ ...t }));
    next.audioTracks = target.audioTracks.map((t) => ({ ...t }));
    return next;
  }

  if (step.kind === 'captions') {
    next.captions = target.captions ? { ...target.captions } : undefined;
    return next;
  }

  if (step.kind === 'remove' && step.clipId) {
    next.clips = next.clips.filter((c) => c.id !== step.clipId);
    return next;
  }

  if (!targetClip) return next;

  for (const vt of target.videoTracks) {
    if (!next.videoTracks.some((t) => t.id === vt.id)) next.videoTracks.push({ ...vt });
  }
  for (const at of target.audioTracks) {
    if (!next.audioTracks.some((t) => t.id === at.id)) next.audioTracks.push({ ...at });
  }

  const idx = next.clips.findIndex((c) => c.id === targetClip.id);
  if (idx === -1) {
    const placed = cloneProject({ ...target, clips: [targetClip] }).clips[0];
    if (step.kind === 'place') {
      delete placed.grade;
      delete placed.transitionIn;
      delete placed.transform;
    }
    next.clips.push(placed);
  } else {
    const cur = next.clips[idx];
    if (step.kind === 'grade') {
      cur.grade = targetClip.grade ? { ...targetClip.grade } : undefined;
    } else if (step.kind === 'transition') {
      cur.transitionIn = targetClip.transitionIn ? { ...targetClip.transitionIn } : undefined;
    } else if (step.kind === 'zoom') {
      cur.transform = targetClip.transform ? JSON.parse(JSON.stringify(targetClip.transform)) : undefined;
    } else if (step.kind === 'audio') {
      cur.gainDB = targetClip.gainDB;
      cur.fadeIn = targetClip.fadeIn;
      cur.fadeOut = targetClip.fadeOut;
    } else {
      next.clips[idx] = cloneProject({ ...target, clips: [targetClip] }).clips[0];
    }
  }

  sanitizeProject(next);
  return next;
}
