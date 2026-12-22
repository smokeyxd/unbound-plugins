import { flux, patcher } from '@unbound-app/api';

import { VOICE_ISOLATION } from '~/flux/mic-modes';
import type { CallAudio } from '~/lib/call-audio';

const MediaEngineStore = flux.getStore('MediaEngine');

/**
 * @description Keeps Krisp on in calls without Apple's voice unit. Discord turns it off when the user picked Voice
 * Isolation in Control Center, and leaves the noise to iOS. But an app "must adopt the Core Audio AUVoiceIO audio unit"
 * for that (https://developer.apple.com/videos/play/wwdc2021/10047/), so nothing would filter these calls.
 * @param audio Which calls those are.
 */
export function keepKrisp(audio: CallAudio): void {
	if (typeof MediaEngineStore.getSystemMicrophoneMode !== 'function') {
		logger.warn('Krisp with Voice Isolation skipped: Discord moved getSystemMicrophoneMode.');

		return;
	}

	patcher.after(MediaEngineStore, 'getSystemMicrophoneMode', ({ result }) =>
		result === VOICE_ISOLATION && audio.isPlain() ? 'standard' : result,
	);
}
