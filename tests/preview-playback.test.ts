import { describe,it,expect } from 'vitest';
import { selectPlaybackProject, clampPreviewTime, canLiftPlaybackStrip, isPlaybackControlKey } from '../src/renderer/engine/previewPlayback';

describe('read-only preview transport policy',()=>{
 it('uses displayed draft priority rather than applied project for duration/audio',()=>{
  expect(selectPlaybackProject('specialist','director','magic','live')).toBe('specialist');
  expect(selectPlaybackProject(null,'director','magic','live')).toBe('director');
  expect(selectPlaybackProject(null,null,'magic','live')).toBe('magic');
  expect(selectPlaybackProject(null,null,null,'live')).toBe('live');
 });
 it('bounds seeks to visible duration, rejects nonfinite, handles empty or shortened draft',()=>{
  expect(clampPreviewTime(90,42)).toBe(42);
  expect(clampPreviewTime(-1,42)).toBe(0);
  expect(clampPreviewTime(NaN,42)).toBe(0);
  expect(clampPreviewTime(90,NaN)).toBe(0);
  expect(clampPreviewTime(90,0)).toBe(0);
 });
 it('permits read-only controls in edit thinking/show but never replay, modal, or idle',()=>{
  expect(canLiftPlaybackStrip(true,true,null,false)).toBe(true);
  expect(canLiftPlaybackStrip(true,false,'magic',false)).toBe(true);
  expect(canLiftPlaybackStrip(true,true,'replay',false)).toBe(false);
  expect(canLiftPlaybackStrip(true,true,'magic',true)).toBe(false);
  expect(canLiftPlaybackStrip(true,false,null,false)).toBe(false);
  expect(canLiftPlaybackStrip(false,true,'magic',false)).toBe(false);
 });
 it('whitelists native input/button keys only; never Escape, edits or modified shortcuts',()=>{
  expect(isPlaybackControlKey('range','ArrowLeft',false)).toBe(true);
  expect(isPlaybackControlKey('range','End',false)).toBe(true);
  expect(isPlaybackControlKey('button',' ',false)).toBe(true);
  expect(isPlaybackControlKey('button','Enter',false)).toBe(true);
  for (const key of ['Escape','Delete','i','z','s']) expect(isPlaybackControlKey('range',key,false)).toBe(false);
  expect(isPlaybackControlKey('range','ArrowLeft',true)).toBe(false);
  expect(isPlaybackControlKey(null,'Enter',false)).toBe(false);
 });
});
