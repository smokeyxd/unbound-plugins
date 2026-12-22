import type { FluxStore } from '@unbound-app/api/flux';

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
	}
}
