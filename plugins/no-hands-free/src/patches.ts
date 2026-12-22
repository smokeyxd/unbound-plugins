// Keeps Krisp on when Voice Isolation is picked in Control Center. Discord turns it off then, but Voice
// Isolation needs Apple's voice unit, which these calls don't use (WWDC21, session 10047).
// Exports: keepKrisp

import { flux, patcher } from '@unbound-app/api';

import { VOICE_ISOLATION } from '~/flux/mic-modes';
import type { CallAudio } from '~/lib/call-audio';

const MediaEngineStore = flux.getStore('MediaEngine');

export function keepKrisp(audio: CallAudio): void {
	if (typeof MediaEngineStore.getSystemMicrophoneMode !== 'function') {
		logger.warn('Krisp with Voice Isolation skipped: Discord moved getSystemMicrophoneMode.');

		return;
	}

	patcher.after(MediaEngineStore, 'getSystemMicrophoneMode', ({ result }) =>
		result === VOICE_ISOLATION && audio.isPlain() ? 'standard' : result,
	);
}
