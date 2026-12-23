import { LuciaStage, type StageOptions } from './stage.ts';
import type { AvatarStage } from './types.ts';

export { getAudioContext, getVoiceAnalyser, resumeAudio } from './audio.ts';
export type { AvatarGesture, AvatarMood, AvatarStage, SpeakInput } from './types.ts';

/** Crea a Lucía. `assetBase` es la carpeta con `lucia.glb`; por defecto, `avatar/` del sitio. */
export function createAvatarStage(opts?: StageOptions): AvatarStage {
  return new LuciaStage(opts);
}
