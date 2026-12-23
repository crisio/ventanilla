import type { Human } from '../humano/find.ts';
import type { AvatarStage } from './types.ts';

export { getAudioContext, getVoiceAnalyser, resumeAudio } from './audio.ts';
export type { AvatarGesture, AvatarMood, AvatarStage, SpeakInput } from './types.ts';

/** Quién atiende según la dirección: `?avatar=fijo` y `?avatar=3d` mandan sobre todo lo demás. */
export async function chooseAvatar(token: string | null): Promise<'fijo' | '3d' | Human> {
  const asked = new URLSearchParams(location.search).get('avatar');
  if (asked === 'fijo' || asked === '3d') return asked;
  const { findHuman } = await import('../humano/find.ts');
  return (await findHuman(token)) ?? '3d';
}

/** Cada avatar se descarga solo si toca: con un rostro realista, three.js no llega ni a pedirse. */
export async function createAvatarStage(human: Human | null): Promise<AvatarStage> {
  if (human) {
    const { HumanStage } = await import('../humano/stage.ts');
    return new HumanStage(human);
  }
  const { LuciaStage } = await import('./stage.ts');
  return new LuciaStage();
}
