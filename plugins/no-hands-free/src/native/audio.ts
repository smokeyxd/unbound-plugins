// The native code, for iPhone only.
// Exports: openSession, createUnitSwap, openPlayer

import { definePlatform, type NativeBridge } from '@unbound-app/api/native';

import { openAudioSession, type AudioSession } from '~/native/ios/audio-session';
import { createAudioUnitSwap, type AudioUnitSwap } from '~/native/ios/audio-unit';
import { createPlayer, type Player } from '~/native/ios/player';

export const openSession: (native: NativeBridge) => AudioSession = definePlatform({
	ios: openAudioSession,
});
export const createUnitSwap: (native: NativeBridge) => AudioUnitSwap = definePlatform({
	ios: createAudioUnitSwap,
});
export const openPlayer: (native: NativeBridge) => Player = definePlatform({
	ios: createPlayer,
});
export type { AudioSession, AudioUnitSwap, Player };
