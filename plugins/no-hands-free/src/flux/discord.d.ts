import type { FluxStore } from '@unbound-app/api/flux';

/** How Discord's voice engine treats what it records. */
export type VoiceProcessing = {
	echoCancellation: boolean;
	echoCancellationPreEcho: boolean;
	noiseSuppression: boolean;
	automaticGainControlConfig: { enabled: boolean };
	noiseCancellation: boolean;
};

/** Discord's voice engine, which records calls and voice messages. */
export type MediaEngine = {
	/** Rejects when the engine can't record. */
	startLocalAudioRecording(processing: VoiceProcessing): Promise<void>;
	/** Hands over the file, or nothing when there is none. */
	stopLocalAudioRecording(callback: (file: string | undefined, ms: number) => void): void;
};

declare module '@unbound-app/api/flux' {
	interface FluxActions {
		/** The voice connection of a call, or of a stream in it, moved on. */
		RTC_CONNECTION_STATE: { state: string };
	}

	interface FluxStores {
		/** The voice connection of the current call. */
		RTCConnection: FluxStore & {
			/** The channel being called, while there is a connection, reconnecting included. */
			getChannelId(): string | null | undefined;
		};
		/** The user's voice settings, and the engine they go to. */
		MediaEngine: FluxStore & {
			getMediaEngine(): MediaEngine;
			getEchoCancellation(): boolean;
			getNoiseSuppression(): boolean;
			getAutomaticGainControl(): boolean;
			/** Whether Krisp is on. */
			getNoiseCancellation(): boolean;
			/** The mic mode picked in iOS's Control Center, such as `voice_isolation`. */
			getSystemMicrophoneMode(): string | null | undefined;
		};
	}
}
