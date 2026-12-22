import { flux } from '@unbound-app/api';

import { VOICE_ISOLATION, WIDE_SPECTRUM } from '~/flux/mic-modes';
import { PATIENCE_MS } from '~/lib/constants';
import { wait } from '~/lib/wait';

/** Records the mic the way Discord records a call. */
export type Recorder = {
	/** Rejects when Discord can't record. */
	start(): Promise<void>;
	/** Resolves with the file, or with `undefined` when there is none. */
	stop(): Promise<string | undefined>;
};

const MediaEngineStore = flux.getStore('MediaEngine');

/**
 * @description Tells whether Discord filters the mic with Krisp. It turns Krisp off when iOS is asked to filter noise, or
 * to leave it in.
 * @returns Whether it does.
 */
export function usesKrisp(): boolean {
	const mode = MediaEngineStore.getSystemMicrophoneMode?.();

	return (
		MediaEngineStore.getNoiseCancellation() && mode !== VOICE_ISOLATION && mode !== WIDE_SPECTRUM
	);
}

/**
 * @description Records through Discord's voice engine, which is what voice messages do too, with the echo, noise and
 * volume handling of calls. The one difference to a call is that nothing gets lost on the way.
 */
export const recorder: Recorder = {
	async start() {
		const engine = MediaEngineStore.getMediaEngine();
		let hasStarted = false;
		const started = engine
			.startLocalAudioRecording({
				echoCancellation: MediaEngineStore.getEchoCancellation(),
				echoCancellationPreEcho: false,
				noiseSuppression: MediaEngineStore.getNoiseSuppression(),
				automaticGainControlConfig: { enabled: MediaEngineStore.getAutomaticGainControl() },
				noiseCancellation: usesKrisp(),
			})
			.then(() => {
				hasStarted = true;
			});

		await Promise.race([started, wait(PATIENCE_MS)]);

		if (hasStarted) return;

		// If it still starts, it has to end too.
		started.then(
			() => engine.stopLocalAudioRecording(() => {}),
			() => {},
		);

		throw new Error('Discord never started recording.');
	},

	stop() {
		return Promise.race([
			new Promise<string | undefined>((resolve) => {
				MediaEngineStore.getMediaEngine().stopLocalAudioRecording((file) =>
					resolve(file || undefined),
				);
			}),
			wait(PATIENCE_MS).then(() => undefined),
		]);
	},
};
