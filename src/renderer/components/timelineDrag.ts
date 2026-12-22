import { cloneProject, linkedIds, newId } from '../../shared/project';
import type { Project } from '../../shared/types';

export function createTimelineDuplicate(project: Project, selected: string[], primaryId: string) {
  const before = cloneProject(project);
  const draft = cloneProject(before);
  const sources = linkedIds(before, [...selected, primaryId]);
  const linkRemap = new Map<string, string>();
  const ids: string[] = [];
  let copyId = primaryId;
  for (const copy of [...draft.clips]) {
    if (!sources.has(copy.id)) continue;
    const originalId = copy.id;
    const duplicate = structuredClone(copy);
    duplicate.id = newId();
    if (copy.linkID) {
      if (!linkRemap.has(copy.linkID)) linkRemap.set(copy.linkID, newId());
      duplicate.linkID = linkRemap.get(copy.linkID);
    }
    draft.clips.push(duplicate);
    ids.push(duplicate.id);
    if (originalId === primaryId) copyId = duplicate.id;
  }
  return { before, draft, ids, copyId };
}

export function finishTimelineDuplicate(
  before: Project,
  moved: boolean,
  mutate: (change: (project: Project) => void, recordHistory: boolean) => void,
  placement?: (project: Project) => void,
): boolean {
  if (!moved) return false;
  // The live preview already contains the copies; undo must capture the
  // pre-gesture project, not the duplicate group's starting placement.
  mutate((project) => Object.assign(project, cloneProject(before)), false);
  if (!placement) return false;
  mutate(placement, true);
  return true;
}

export function moveTimelineGroup(project: Project, group: Set<string>, requestedDelta: number): number {
  const moving = project.clips.filter((clip) => group.has(clip.id));
  if (!moving.length) return 0;
  const leftmost = moving.reduce((min, clip) => Math.min(min, clip.start), Infinity);
  // Clamp the group once, otherwise individual clipping to zero changes the
  // time between selected (or linked) clips.
  const delta = Math.max(requestedDelta, -leftmost);
  for (const clip of moving) clip.start += delta;
  return delta;
}

export function timelineClipMoved(before: Project, after: Project, id: string | undefined): boolean {
  const initial = before.clips.find((clip) => clip.id === id);
  const placed = after.clips.find((clip) => clip.id === id);
  return Boolean(initial && placed && Math.abs(placed.start - initial.start) > 1e-6);
}
