// Tells the plugin when a call starts, connects and ends.
// Exports: listenToCalls

import { flux } from '@unbound-app/api';

import type { CallAudio } from '~/lib/call-audio';

const RTCConnectionStore = flux.getStore('RTCConnection');

/**
 * @description Follows the user's calls. Uses the RTCConnection store and the `RTC_CONNECTION_STATE` action.
 */
export function listenToCalls(audio: CallAudio): void {
	// Not the selected voice channel, since Discord restores that one at launch.
	const follow = () => audio.setCall(RTCConnectionStore.getChannelId());

	audio.begin(RTCConnectionStore.getChannelId());

	flux.onStoreChange(RTCConnectionStore, follow);

	flux.onAction('RTC_CONNECTION_STATE', ({ state }) => {
		// The store can be late, and this has to come before Discord starts the audio.
		follow();

		if (state === 'RTC_CONNECTED') audio.connected();
	});
}
