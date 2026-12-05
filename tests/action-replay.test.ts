import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { buildReplayPlan } from '../src/shared/magicPlan';
import { createEmptyProject, createSolidClip } from '../src/shared/project';
import { ActionHistoryEntry } from '../src/shared/types';

describe('Action history, batch undo & replay choreography', () => {
  it('infers roles and labels from timeline mutations', () => {
    const store = new ProjectStore();

    store.mutate((p) => {
      p.clips.push(createSolidClip(p, '#FF0000', 0, 2));
    });
    expect(store.undoEntries).toHaveLength(1);
    expect(store.undoEntries[0].role).toBe('Cutter');
    expect(store.undoEntries[0].label).toContain('Placed');

    store.mutate((p) => {
      p.clips[0].grade = { look: 'teal-orange', lookIntensity: 0.8 };
    });
    expect(store.undoEntries[1].role).toBe('Color');
    expect(store.undoEntries[1].label).toBe('Look: teal-orange');

    store.mutate((p) => {
      p.clips[0].transform = { scale: 1.2, x: 0, y: 0 };
    });
    expect(store.undoEntries[2].role).toBe('Motion');
    expect(store.undoEntries[2].label).toBe('Scale 1.20x');
  });

  it('keeps explicit metadata, returns replay pairs and batch-undoes cleanly', () => {
    const store = new ProjectStore();

    store.mutate(
      (p) => {
        p.clips.push(createSolidClip(p, '#00FF00', 0, 1));
      },
      true,
      { actor: 'Codex', role: 'Cutter', label: 'Insert B-roll' }
    );
    store.mutate(
      (p) => {
        p.clips.push(createSolidClip(p, '#0000FF', 1, 1));
      },
      true,
      { actor: 'Vectrail AI', role: 'Motion', label: 'Add PiP card', toolName: 'add_pip' }
    );
    store.mutate(
      (p) => {
        p.clips[0].grade = { exposure: 0.2 };
      },
      true,
      { actor: 'Vectrail AI', role: 'Color', label: 'Warm grade' }
    );

    expect(store.undoEntries.map((e) => e.label)).toEqual(['Insert B-roll', 'Add PiP card', 'Warm grade']);
    expect(store.undoEntries[1].toolName).toBe('add_pip');
    expect(store.snapshot().actionHistory).toHaveLength(3);

    const pair = store.getReplayPair(0, 2);
    expect(pair).not.toBeNull();
    expect(pair?.entries).toHaveLength(2);
    expect(pair?.before.clips).toHaveLength(0);
    expect(pair?.after.clips).toHaveLength(2);

    expect(store.undoTo(1)).toBe(true);
    expect(store.project.clips).toHaveLength(1);
    expect(store.undoEntries).toHaveLength(1);
    expect(store.redoStack).toHaveLength(2);

    expect(store.redo()).toBe(true);
    expect(store.project.clips).toHaveLength(2);
    expect(store.undoEntries).toHaveLength(2);
  });

  it('builds a dense multi-actor replay plan with valid timings', () => {
    const before = createEmptyProject();
    const after = createEmptyProject();
    const clip = createSolidClip(after, '#FF0000', 0, 2);
    clip.grade = { look: 'teal-orange' };
    clip.transform = { scale: 1.3, x: 0.02, y: 0 };
    after.clips.push(clip);

    const entries: ActionHistoryEntry[] = [
      {
        id: 'a1',
        index: 0,
        timestamp: Date.now(),
        actor: 'Vectrail AI',
        role: 'Cutter',
        label: 'Place hero clip',
        clipID: clip.id,
      },
      {
        id: 'a2',
        index: 1,
        timestamp: Date.now(),
        actor: 'Vectrail AI',
        role: 'Color',
        label: 'Look: teal-orange',
        toolName: 'set_grade',
        clipID: clip.id,
      },
      {
        id: 'a3',
        index: 2,
        timestamp: Date.now(),
        actor: 'Vectrail AI',
        role: 'Motion',
        label: 'Scale 1.30x',
        detail: '3 keyframes',
        toolName: 'set_transform',
        clipID: clip.id,
      },
    ];

    const plan = buildReplayPlan(before, after, entries, 2);
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.totalDurationMs).toBeGreaterThan(0);
    expect(plan.actors.length).toBeGreaterThanOrEqual(1);
    for (const step of plan.steps) {
      expect(step.startMs).toBeGreaterThanOrEqual(0);
      expect(step.endMs).toBeGreaterThan(step.startMs);
      expect(step.endMs).toBeLessThanOrEqual(plan.totalDurationMs);
    }
  });
});
