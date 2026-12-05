import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Clip, MediaAsset, Project, Transcript } from '../../shared/types';
import { clipEnd, clipName, newId, projectDuration, rgbaToHex } from '../../shared/project';
import { buildCaptionBlocks, joinCaptionWords } from '../../shared/captions';
import { clipSourceLength } from '../../shared/speedRamp';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toRationalTime(seconds: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps || 30));
  const frames = Math.max(0, Math.round(seconds * safeFps));
  if (frames === 0) return '0s';
  return `${frames}/${safeFps}s`;
}

function assetFileUri(filePath: string): string {
  try {
    return pathToFileURL(filePath).toString();
  } catch {
    return `file:///${filePath.replace(/\\/g, '/')}`;
  }
}

/**
 * Serializes a Vectrail Project into Final Cut Pro XML v1.9 (compatible with DaVinci Resolve, Final Cut Pro, Premiere).
 */
export function buildFcpxml(project: Project, title = 'Vectrail Sequence'): string {
  const fps = Math.max(1, Math.round(project.fps || 30));
  const seqDur = Math.max(1 / fps, projectDuration(project));
  const formatId = 'r1';
  const usedAssets = new Map<string, { refId: string; asset: MediaAsset }>();
  let assetCounter = 2;

  for (const clip of project.clips) {
    if (!clip.assetID || usedAssets.has(clip.assetID)) continue;
    const asset = project.assets.find((a) => a.id === clip.assetID);
    if (asset) {
      usedAssets.set(asset.id, { refId: `r${assetCounter++}`, asset });
    }
  }

  const assetXml: string[] = [];
  for (const { refId, asset } of usedAssets.values()) {
    const isAudio = asset.kind === 'audio';
    const hasVideo = asset.kind === 'video' || asset.kind === 'image';
    const hasAudio = asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio !== false);
    const dur = asset.kind === 'image' ? Math.max(seqDur, 10) : Math.max(1 / fps, asset.duration);
    assetXml.push(
      `    <asset id="${refId}" name="${escapeXml(asset.name)}" src="${escapeXml(assetFileUri(asset.path))}" start="0s" duration="${toRationalTime(dur, fps)}" hasVideo="${hasVideo ? 1 : 0}" hasAudio="${hasAudio ? 1 : 0}"${hasVideo ? ` format="${formatId}"` : ''}${isAudio ? ' audioSources="1" audioChannels="2"' : ''}/>`
    );
  }

  const primaryTrackId = project.videoTracks[0]?.id ?? 'V1';
  const v1Clips = project.clips
    .filter((c) => c.trackID === primaryTrackId)
    .sort((a, b) => a.start - b.start);

  const buildLaneElements = (hostClipStart: number, laneClips: Array<{ clip: Clip; lane: number }>): string => {
    return laneClips
      .map(({ clip, lane }) => {
        const offset = toRationalTime(Math.max(0, clip.start - hostClipStart), fps);
        const dur = toRationalTime(clip.duration, fps);
        const srcStart = toRationalTime(clip.sourceStart ?? 0, fps);
        if (clip.kind === 'text') {
          return `          <title name="${escapeXml(clipName(project, clip))}" lane="${lane}" offset="${offset}" duration="${dur}" start="0s">\n            <text><text-style ref="ts-${escapeXml(clip.id)}">${escapeXml(clip.text?.string ?? '')}</text-style></text>\n          </title>`;
        }
        const mapped = clip.assetID ? usedAssets.get(clip.assetID) : undefined;
        if (!mapped) {
          return `          <gap name="${escapeXml(clipName(project, clip))}" lane="${lane}" offset="${offset}" duration="${dur}" start="0s"/>`;
        }
        return `          <asset-clip name="${escapeXml(clipName(project, clip))}" ref="${mapped.refId}" lane="${lane}" offset="${offset}" duration="${dur}" start="${srcStart}"${clip.kind === 'audio' ? ' enabled="1"' : ''}/>`;
      })
      .join('\n');
  };

  const otherClips = project.clips
    .filter((c) => c.trackID !== primaryTrackId)
    .map((c) => {
      const vIdx = project.videoTracks.findIndex((t) => t.id === c.trackID);
      const aIdx = project.audioTracks.findIndex((t) => t.id === c.trackID);
      const lane = vIdx >= 1 ? vIdx : aIdx >= 0 ? -(aIdx + 1) : 1;
      return { clip: c, lane };
    })
    .sort((a, b) => a.clip.start - b.clip.start);

  const spineLines: string[] = [];
  let cursor = 0;
  let lanesAttached = false;
  for (const c of v1Clips) {
    if (c.start > cursor + 1 / (fps * 2)) {
      const gapDur = c.start - cursor;
      const gapLanes = !lanesAttached ? buildLaneElements(cursor, otherClips) : '';
      lanesAttached = true;
      if (gapLanes) {
        spineLines.push(
          `        <gap name="Gap" offset="${toRationalTime(cursor, fps)}" duration="${toRationalTime(gapDur, fps)}" start="0s">\n${gapLanes}\n        </gap>`
        );
      } else {
        spineLines.push(`        <gap name="Gap" offset="${toRationalTime(cursor, fps)}" duration="${toRationalTime(gapDur, fps)}" start="0s"/>`);
      }
    }
    const mapped = c.assetID ? usedAssets.get(c.assetID) : undefined;
    const children = !lanesAttached ? buildLaneElements(c.start, otherClips) : '';
    lanesAttached = true;
    if (mapped) {
      const attrs = `name="${escapeXml(clipName(project, c))}" ref="${mapped.refId}" offset="${toRationalTime(c.start, fps)}" duration="${toRationalTime(c.duration, fps)}" start="${toRationalTime(c.sourceStart ?? 0, fps)}"`;
      spineLines.push(children ? `        <asset-clip ${attrs}>\n${children}\n        </asset-clip>` : `        <asset-clip ${attrs}/>`);
    } else {
      const attrs = `name="${escapeXml(clipName(project, c))}" offset="${toRationalTime(c.start, fps)}" duration="${toRationalTime(c.duration, fps)}" start="0s"`;
      spineLines.push(children ? `        <gap ${attrs}>\n${children}\n        </gap>` : `        <gap ${attrs}/>`);
    }
    cursor = Math.max(cursor, clipEnd(c));
  }
  if (!lanesAttached && otherClips.length) {
    const gapLanes = buildLaneElements(0, otherClips);
    spineLines.push(
      `        <gap name="Gap" offset="0s" duration="${toRationalTime(seqDur, fps)}" start="0s">\n${gapLanes}\n        </gap>`
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.9">',
    '  <resources>',
    `    <format id="${formatId}" name="FFVideoFormat${project.width}x${project.height}p${fps}" frameDuration="1/${fps}s" width="${project.width}" height="${project.height}"/>`,
    ...assetXml,
    '  </resources>',
    '  <library>',
    `    <event name="${escapeXml(title)}">`,
    `      <project name="${escapeXml(title)}">`,
    `        <sequence format="${formatId}" duration="${toRationalTime(seqDur, fps)}" tcStart="0s" tcFormat="NDF">`,
    '          <spine>',
    ...spineLines,
    '          </spine>',
    '        </sequence>',
    '      </project>',
    '    </event>',
    '  </library>',
    '</fcpxml>',
    '',
  ].join('\n');
}

const toUs = (sec: number) => Math.max(0, Math.round(sec * 1_000_000));

/**
 * Exports a Jianying / CapCut-compatible draft folder (`draft_content.json` and `draft_meta_info.json`).
 */
export function exportJianyingDraft(
  project: Project,
  title: string,
  draftDir: string,
  transcripts: Record<string, Transcript> = {}
): { dir: string; files: string[]; duration: number; clipCount: number } {
  fs.mkdirSync(draftDir, { recursive: true });
  const seqDur = projectDuration(project);
  const fps = Math.max(1, Math.round(project.fps || 30));
  const draftId = newId();

  const videos: Array<Record<string, unknown>> = [];
  const audios: Array<Record<string, unknown>> = [];
  const texts: Array<Record<string, unknown>> = [];
  const metaMaterials: Array<Record<string, unknown>> = [];
  const materialIdByClip = new Map<string, string>();

  for (const clip of project.clips) {
    const matId = newId();
    materialIdByClip.set(clip.id, matId);
    const asset = clip.assetID ? project.assets.find((a) => a.id === clip.assetID) : undefined;
    if (clip.kind === 'text') {
      texts.push({
        id: matId,
        type: 'text',
        content: JSON.stringify({
          text: clip.text?.string ?? '',
          styles: [{ fill: { content: { solid: { color: [1, 1, 1] } } }, size: clip.text?.size ?? 64 }],
        }),
        font_size: clip.text?.size ?? 64,
        text_color: rgbaToHex(clip.text?.color),
      });
    } else if (clip.kind === 'audio' && asset) {
      audios.push({
        id: matId,
        type: 'extract_music',
        name: asset.name,
        path: asset.path,
        duration: toUs(asset.duration),
      });
      metaMaterials.push({
        id: matId,
        file_Path: asset.path,
        metetype: 'music',
        duration: toUs(asset.duration),
      });
    } else if (asset) {
      videos.push({
        id: matId,
        type: asset.kind === 'image' ? 'photo' : 'video',
        material_name: asset.name,
        path: asset.path,
        width: asset.width ?? project.width,
        height: asset.height ?? project.height,
        duration: toUs(asset.kind === 'image' ? Math.max(clip.duration, 10) : asset.duration),
      });
      metaMaterials.push({
        id: matId,
        file_Path: asset.path,
        metetype: asset.kind === 'image' ? 'photo' : 'video',
        duration: toUs(asset.duration),
      });
    }
  }

  const mapSegments = (trackClips: Clip[]) =>
    trackClips
      .sort((a, b) => a.start - b.start)
      .map((c) => ({
        id: newId(),
        material_id: materialIdByClip.get(c.id) ?? '',
        source_timerange: {
          start: toUs(c.sourceStart ?? 0),
          duration: toUs(clipSourceLength(c)),
        },
        target_timerange: {
          start: toUs(c.start),
          duration: toUs(c.duration),
        },
        speed: c.speed ?? 1,
        volume: Math.pow(10, (c.gainDB ?? 0) / 20),
        clip: {
          alpha: c.transform?.opacity ?? 1,
          rotation: c.transform?.rotation ?? 0,
          scale: { x: c.transform?.scale ?? 1, y: c.transform?.scale ?? 1 },
          transform: { x: (c.transform?.x ?? 0) * 2, y: -(c.transform?.y ?? 0) * 2 },
        },
        visible: true,
      }));

  const captionSegments: Array<Record<string, unknown>> = [];
  if (project.captions && !project.captions.hidden) {
    const blocks = buildCaptionBlocks(project, transcripts);
    for (const blk of blocks) {
      const txt = joinCaptionWords(blk.words).trim();
      if (!txt) continue;
      const matId = newId();
      texts.push({
        id: matId,
        type: 'subtitle',
        content: JSON.stringify({
          text: txt,
          styles: [{ fill: { content: { solid: { color: [1, 1, 1] } } }, size: project.captions.size ?? 64 }],
        }),
        font_size: project.captions.size ?? 64,
        text_color: '#ffffff',
      });
      captionSegments.push({
        id: newId(),
        material_id: matId,
        source_timerange: { start: 0, duration: toUs(Math.max(0.1, blk.end - blk.start)) },
        target_timerange: { start: toUs(blk.start), duration: toUs(Math.max(0.1, blk.end - blk.start)) },
        clip: {
          alpha: 1,
          rotation: 0,
          scale: { x: 1, y: 1 },
          transform: { x: 0, y: -(project.captions.position - 0.5) * 2 },
        },
        visible: true,
      });
    }
  }

  const tracks = [
    ...project.videoTracks.map((tr) => ({
      id: tr.id,
      type: 'video',
      segments: mapSegments(project.clips.filter((c) => c.trackID === tr.id && c.kind !== 'text')),
    })),
    ...project.videoTracks
      .map((tr) => ({
        id: `${tr.id}-text`,
        type: 'text',
        segments: mapSegments(project.clips.filter((c) => c.trackID === tr.id && c.kind === 'text')),
      }))
      .filter((t) => t.segments.length > 0),
    ...(captionSegments.length > 0
      ? [
          {
            id: 'captions-track',
            type: 'text',
            segments: captionSegments,
          },
        ]
      : []),
    ...project.audioTracks.map((tr) => ({
      id: tr.id,
      type: 'audio',
      segments: mapSegments(project.clips.filter((c) => c.trackID === tr.id)),
    })),
  ];

  const draftContent = {
    id: draftId,
    name: title,
    version: 360000,
    fps,
    duration: toUs(seqDur),
    canvas_config: {
      width: project.width,
      height: project.height,
      ratio: 'custom',
    },
    materials: {
      videos,
      audios,
      texts,
    },
    tracks,
  };

  const draftMetaInfo = {
    draft_id: draftId,
    draft_name: title,
    draft_fold_path: draftDir,
    tm_duration: toUs(seqDur),
    tm_draft_create: Date.now() * 1000,
    tm_draft_modified: Date.now() * 1000,
    draft_materials: [{ type: 0, value: metaMaterials }],
  };

  const contentPath = path.join(draftDir, 'draft_content.json');
  const metaPath = path.join(draftDir, 'draft_meta_info.json');
  fs.writeFileSync(contentPath, JSON.stringify(draftContent, null, 2), 'utf8');
  fs.writeFileSync(metaPath, JSON.stringify(draftMetaInfo, null, 2), 'utf8');
  return {
    dir: draftDir,
    files: [contentPath, metaPath],
    duration: Math.round(seqDur * 1000) / 1000,
    clipCount: project.clips.length,
  };
}
