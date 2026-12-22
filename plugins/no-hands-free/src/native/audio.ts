import { definePlatform, type NativeBridge } from '@unbound-app/api/native';

import { openAudioSession, type AudioSession } from '~/native/ios/audio-session';
import { createAudioUnitSwap, type AudioUnitSwap } from '~/native/ios/audio-unit';

export const openSession: (native: NativeBridge) => AudioSession = definePlatform({
	ios: openAudioSession,
});
export const createUnitSwap: (native: NativeBridge) => AudioUnitSwap = definePlatform({
	ios: createAudioUnitSwap,
});
export type { AudioSession, AudioUnitSwap };
