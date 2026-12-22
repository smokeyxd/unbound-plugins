// Records the mic through Discord's voice engine, like a call does. Needed for the mic test.
// Exports: recorder, usesKrisp

import { flux } from '@unbound-app/api';

import { VOICE_ISOLATION, WIDE_SPECTRUM } from '~/flux/mic-modes';
import { PATIENCE_MS } from '~/lib/constants';
import { wait } from '~/lib/wait';

export type Recorder = {
	start(): Promise<void>;
	stop(): Promise<string | undefined>;
};

const MediaEngineStore = flux.getStore('MediaEngine');

export function usesKrisp(): boolean {
	const mode = MediaEngineStore.getSystemMicrophoneMode?.();

	return (
		MediaEngineStore.getNoiseCancellation() && mode !== VOICE_ISOLATION && mode !== WIDE_SPECTRUM
	);
}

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

		// It can still start late, and then it has to stop.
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
