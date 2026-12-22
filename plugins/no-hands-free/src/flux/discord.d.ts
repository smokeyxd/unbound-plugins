// Types for the parts of Discord the plugin uses.

import type { FluxStore } from '@unbound-app/api/flux';

export type VoiceProcessing = {
	echoCancellation: boolean;
	echoCancellationPreEcho: boolean;
	noiseSuppression: boolean;
	automaticGainControlConfig: { enabled: boolean };
	noiseCancellation: boolean;
};

export type MediaEngine = {
	startLocalAudioRecording(processing: VoiceProcessing): Promise<void>;
	stopLocalAudioRecording(callback: (file: string | undefined, ms: number) => void): void;
};

declare module '@unbound-app/api/flux' {
	interface FluxActions {
		RTC_CONNECTION_STATE: { state: string };
	}

	interface FluxStores {
		RTCConnection: FluxStore & {
			getChannelId(): string | null | undefined;
		};
		MediaEngine: FluxStore & {
			getMediaEngine(): MediaEngine;
			getEchoCancellation(): boolean;
			getNoiseSuppression(): boolean;
			getAutomaticGainControl(): boolean;
			getNoiseCancellation(): boolean;
			getSystemMicrophoneMode(): string | null | undefined;
		};
	}
}
