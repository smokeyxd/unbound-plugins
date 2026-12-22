import { flux } from '@unbound-app/api';

import type { CallAudio } from '~/lib/call-audio';

const RTCConnectionStore = flux.getStore('RTCConnection');

/**
 * @description Follows calls through Discord's voice connection, which exists exactly as long as a call does. The
 * selected voice channel would not do: Discord restores it at launch after the app was closed during a call. The first
 * `RTC_CONNECTION_STATE` of a call comes before Discord creates its audio, also when store changes are delayed.
 * @param audio What each event goes to.
 */
export function listenToCalls(audio: CallAudio): void {
	const follow = () => audio.setCall(RTCConnectionStore.getChannelId());

	audio.begin(RTCConnectionStore.getChannelId());

	flux.onStoreChange(RTCConnectionStore, follow);

	flux.onAction('RTC_CONNECTION_STATE', ({ state }) => {
		follow();

		if (state !== 'RTC_CONNECTED') return;

		audio
			.connected()
			.catch((error: unknown) => logger.error('Failed to check the call:', error));
	});
}
