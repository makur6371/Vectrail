import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyResourcePreset, createResourceValues, resolveResourceTarget } from '../src/renderer/components/EditingResourceLibrary';
import { resourcePresets } from '../src/renderer/components/resourceCatalog';
import { createEmptyProject, createSolidClip } from '../src/shared/project';

const dissolve = resourcePresets.find(p => p.category === 'transition' && p.id === 'dissolve')!;
const fade = resourcePresets.find(p => p.category === 'motion' && p.id === 'fade_in')!;
function setup() {
  const project = createEmptyProject(1080, 1920, 24);
  const left = createSolidClip(project, '#000000', 0, 4);
  const right = createSolidClip(project, '#ffffff', 4, 2);
  const next = createSolidClip(project, '#00ff00', 6, 3);
  const applyReferenceTool = vi.fn(async (args) => ({ clipId: args.clipId }));
  vi.stubGlobal('window', { vectrail: {
    getSnapshot: async () => ({ project, uiState: { selectedIds: [left.id] } }),
    applyReferenceTool,
  } });
  return { project, left, right, next, applyReferenceTool };
}

afterEach(() => vi.unstubAllGlobals());

describe('editing resource apply targets', () => {
  it('uses the one eligible renderer selection instead of blindly using the first clip', async () => {
    const { left, right, applyReferenceTool } = setup();
    const result = await applyResourcePreset(dissolve, createResourceValues(dissolve), true, [left.id, right.id]);
    expect(result.clipId).toBe(right.id);
    expect(applyReferenceTool).toHaveBeenCalledWith(expect.objectContaining({mode: 'transition', clipId: right.id}));
  });
  it('requires a choice between multiple eligible targets, but respects an explicit choice', async () => {
    const { right, next, applyReferenceTool } = setup();
    await expect(applyResourcePreset(dissolve, createResourceValues(dissolve), false, [right.id, next.id])).rejects.toThrow(/eligible/);
    expect(applyReferenceTool).not.toHaveBeenCalled();
    const explicit = { ...createResourceValues(dissolve), targetId: next.id };
    expect(resolveResourceTarget([right, next], next.id, [right.id])).toBe(next);
    await applyResourcePreset(dissolve, explicit, false, [right.id]);
    expect(applyReferenceTool).toHaveBeenCalledWith(expect.objectContaining({clipId: next.id}));
  });
  it('rejects a stale/locked explicit target and does not redirect to the timeline selection', async () => {
    const { project, right, next, applyReferenceTool } = setup();
    project.videoTracks[0].locked = true;
    const values = { ...createResourceValues(dissolve), targetId: right.id };
    await expect(applyResourcePreset(dissolve, values, false, [next.id])).rejects.toThrow(/eligible/);
    expect(applyReferenceTool).not.toHaveBeenCalled();
  });
  it('checks the same nearest preceding clip that the timeline engine checks', async () => {
    const { project, right, applyReferenceTool } = setup();
    project.clips.push({ ...right, id: 'closer', start: 2, duration: 1.5 });
    await expect(applyResourcePreset(dissolve, createResourceValues(dissolve), false, [right.id])).rejects.toThrow(/eligible/);
    await expect(applyResourcePreset(fade, createResourceValues(fade), false, [right.id])).rejects.toThrow(/eligible/);
    expect(applyReferenceTool).not.toHaveBeenCalled();
  });
});
