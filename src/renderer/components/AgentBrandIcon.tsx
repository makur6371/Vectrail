import React from 'react';
import { Clapperboard, TerminalSquare, Cpu } from 'lucide-react';
import codex from '../assets/agent-brands/codex.svg';
import claude from '../assets/agent-brands/claude.svg';
import pi from '../assets/agent-brands/pi.svg';
import opencode from '../assets/agent-brands/opencode.svg';
import antigravity from '../assets/agent-brands/antigravity.svg';
import workbuddy from '../assets/agent-brands/workbuddy.svg';


import { resolveModelBrand, type ModelBrand } from "../../shared/modelBrand";
import model_deepseek from "../assets/agent-brands/model-deepseek.svg";
import model_qwen from "../assets/agent-brands/model-qwen.svg";
import model_glm from "../assets/agent-brands/model-glm.svg";
import model_kimi from "../assets/agent-brands/model-kimi.svg";
import model_moonshot from "../assets/agent-brands/model-moonshot.svg";
import model_claude from "../assets/agent-brands/model-claude.svg";
import model_openai from "../assets/agent-brands/model-openai.svg";
import model_gemini from "../assets/agent-brands/model-gemini.svg";
import model_grok from "../assets/agent-brands/model-grok.svg";
import model_minimax from "../assets/agent-brands/model-minimax.svg";

import model_hunyuan from "../assets/agent-brands/model-hunyuan.svg";
import model_doubao from "../assets/agent-brands/model-doubao.svg";
import model_sensenova from "../assets/agent-brands/model-sensenova.svg";
import model_mimo from "../assets/agent-brands/model-mimo.svg";

// Third-party marks for identifying an actual integration only. Complete
// licenses and verified source paths are bundled in public/third-party.
const marks: Record<string, { url: string; mono?: boolean }> = {
  codex: { url: codex },
  claude: { url: claude },
  pi: { url: pi },
  opencode: { url: opencode, mono: true },
  antigravity: { url: antigravity, mono: true },
  workbuddy: { url: workbuddy, mono: true },
};

export function AgentBrandIcon({ id, size = 22, className }: { id: string; size?: number; className?: string }) {
  const mark = marks[id];
  const style: React.CSSProperties = { width: size, height: size, color: 'var(--text)', flexShrink: 0 };
  return (
    <span aria-hidden="true" data-agent-brand={id} data-brand-mark={mark ? 'verified-source' : 'symbol'}
          className={`inline-flex items-center justify-center ${className ?? ''}`} style={style}>
      {mark?.mono
        ? <span style={{ width: '100%', height: '100%', backgroundColor: 'currentColor',
            maskImage: `url("${mark.url}")`, maskRepeat: 'no-repeat', maskSize: 'contain', maskPosition: 'center' }} />
        : mark
          ? <img alt="" src={mark.url} draggable={false} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }} />
          : id === 'cloud' ? <Clapperboard size={size - 2} strokeWidth={1.75}/> : <TerminalSquare size={size - 2} strokeWidth={1.75}/>}
    </span>
  );
}

const modelMarks: Record<ModelBrand, { url: string; mono?: boolean }> = {
  deepseek: { url: model_deepseek },
  qwen: { url: model_qwen },
  glm: { url: model_glm },
  kimi: { url: model_kimi },
  moonshot: { url: model_moonshot, mono: true },
  claude: { url: model_claude },
  openai: { url: model_openai, mono: true },
  gemini: { url: model_gemini },
  grok: { url: model_grok, mono: true },
  minimax: { url: model_minimax },
  hunyuan: { url: model_hunyuan },
  doubao: { url: model_doubao },
  sensenova: { url: model_sensenova },
  mimo: { url: model_mimo, mono: true },
};

export function ModelBrandIcon({ modelId, displayName, group, size = 18, className }: { modelId: string; displayName?: string; group?: string; size?: number; className?: string }) {
  const brand = resolveModelBrand(modelId, displayName, group);
  const mark = brand ? modelMarks[brand] : undefined;
  return <span aria-hidden="true" data-model-brand={brand ?? 'unknown'} className={`inline-flex items-center justify-center ${className ?? ''}`}
    style={{ width: size, height: size, flexShrink: 0, color: 'var(--text)' }}>
    {mark?.mono ? <span style={{ width: '100%', height: '100%', backgroundColor: 'currentColor', maskImage: `url("${mark.url}")`, maskRepeat: 'no-repeat', maskSize: 'contain', maskPosition: 'center' }} />
      : mark ? <img alt="" src={mark.url} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        : <Cpu size={size - 2} strokeWidth={1.75}/>}
  </span>;
}
