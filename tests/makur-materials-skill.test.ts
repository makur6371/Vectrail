import { describe, expect, it } from 'vitest';
import { findBuiltinSkill, listBuiltinSkills } from '../src/shared/skillsRegistry';
import { MAKUR_MATERIALS_AGENT_GUIDANCE, MAKUR_MATERIALS_SKILL_ID } from '../src/shared/makurMaterials';
import { MCP_INSTRUCTIONS } from '../src/main/mcp/tools';

describe('Makur AI materials (agent-only direct MCP integration)', () => {
  it('offers the same skill in the external MCP and bundled Agent guidance', () => {
    expect(listBuiltinSkills().some(s => s.id === MAKUR_MATERIALS_SKILL_ID)).toBe(true);
    const skill = findBuiltinSkill(MAKUR_MATERIALS_SKILL_ID)!;
    for (const marker of ['list_models','generate_image','edit_image','firstLastFrame','requestId','maxBeans','get_run','import_media','add_clip','rembg_cutout','Alpha','GIF']) expect(skill.content).toContain(marker);
    expect(MCP_INSTRUCTIONS).toContain(MAKUR_MATERIALS_AGENT_GUIDANCE);
    expect(MAKUR_MATERIALS_AGENT_GUIDANCE).toContain('user-approved budget');
  });
});