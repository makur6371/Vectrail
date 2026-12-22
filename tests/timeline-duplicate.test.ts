import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { createTimelineDuplicate, finishTimelineDuplicate, timelineClipMoved, moveTimelineGroup } from '../src/renderer/components/timelineDrag';
import { cloneProject, createEmptyProject, resolveOverlaps } from '../src/shared/project';
import type { Clip, Project } from '../src/shared/types';

function fixture() {
  const store = new ProjectStore();
  const project = createEmptyProject(1920, 1080, 30);
  const common = { start: 0, duration: 2, sourceStart: 0, linkID: 'linked-original' };
  const video: Clip = { ...common, id: 'video-original', kind: 'video', trackID: project.videoTracks[0].id };
  const audio: Clip = { ...common, id: 'audio-original', kind: 'audio', trackID: project.audioTracks[0].id };
  project.clips.push(video, audio);
  store.replaceProject(project, false);
  const duplicate = createTimelineDuplicate(store.project, [video.id], video.id);
  const mutate = (change: (p: Project) => void, record: boolean) => {
    const next = cloneProject(store.project);
    change(next);
    store.replaceProject(next, record);
  };
  function place(p: Project) {
    Object.assign(p, cloneProject(duplicate.draft));
    for (const c of p.clips) if (duplicate.ids.includes(c.id)) c.start = 4;
    resolveOverlaps(p, new Set(duplicate.ids));
  }
  return { store, video, duplicate, mutate, place };
}

describe('timeline Alt-drag duplicate history', () => {
  it('commits the linked A/V copies as one step and removes both on undo', () => {
    const { store, video, duplicate, mutate, place } = fixture();
    mutate(place, false); // Simulate live preview before mouseup.
    expect(finishTimelineDuplicate(duplicate.before, true, mutate, place)).toBe(true);
    expect(store.snapshot().actionHistory).toHaveLength(1);
    const copies = store.project.clips.filter(c => duplicate.ids.includes(c.id));
    expect(copies.map(c => c.start)).toEqual([4, 4]);
    expect(copies[0].linkID).toBe(copies[1].linkID);
    expect(copies[0].linkID).not.toBe(video.linkID);
    expect(store.undo()).toBe(true);
    expect(store.project.clips).toEqual(duplicate.before.clips);
    expect(store.redo()).toBe(true);
    expect(store.project.clips.filter(c => duplicate.ids.includes(c.id))).toEqual(copies);
  });

  it('does not create clips or history for an Alt-click without a drag', () => {
    const { store, duplicate, mutate, place } = fixture();
    store.isDirty = false;
    expect(finishTimelineDuplicate(duplicate.before, false, mutate, place)).toBe(false);
    expect(store.project.clips).toHaveLength(2);
    expect(store.snapshot().actionHistory).toHaveLength(0);
    expect(store.isDirty).toBe(false);
  });

  it('cancels a vertical or snap-back gesture rather than overwriting the original in place', () => {
    const { store, duplicate, mutate } = fixture();
    const samePosition = cloneProject(duplicate.draft);
    mutate(p => Object.assign(p, samePosition), false);
    expect(timelineClipMoved(duplicate.draft, samePosition, duplicate.copyId)).toBe(false);
    expect(finishTimelineDuplicate(duplicate.before, true, mutate)).toBe(false);
    expect(store.project.clips).toEqual(duplicate.before.clips);
    expect(store.snapshot().actionHistory).toHaveLength(0);
  });

  it('rolls back an active duplicate preview when the window loses focus', () => {
    const { store, duplicate, mutate, place } = fixture();
    mutate(place, false);
    expect(store.project.clips).toHaveLength(4);
    expect(finishTimelineDuplicate(duplicate.before, true, mutate)).toBe(false);
    expect(store.project.clips).toEqual(duplicate.before.clips);
    expect(store.snapshot().actionHistory).toHaveLength(0);
  });
});


describe('timeline multi-clip drag boundary', () => {
  it('keeps linked A/V and other selected clips aligned when the group reaches zero', () => {
    const { store, video } = fixture();
    const project = store.project;
    project.clips.forEach(clip => { clip.start = 3; });
    project.clips.push({
      id: 'leftmost', kind: 'video', trackID: video.trackID, start: 1, duration: 1,
    });
    project.clips.push({
      id: 'unselected', kind: 'video', trackID: video.trackID, start: 6, duration: 1,
    });
    const moved = moveTimelineGroup(project, new Set(['leftmost', 'video-original', 'audio-original']), -2);
    expect(moved).toBe(-1);
    expect(project.clips.map(c => c.start)).toEqual([2, 2, 0, 6]);
  });

  it('uses the frame-snapped requested movement unchanged away from zero', () => {
    const { store } = fixture();
    const moved = moveTimelineGroup(store.project, new Set(['video-original', 'audio-original']), 13 / 30);
    expect(moved).toBe(13 / 30);
    expect(store.project.clips.map(c => c.start)).toEqual([13 / 30, 13 / 30]);
  });
});
