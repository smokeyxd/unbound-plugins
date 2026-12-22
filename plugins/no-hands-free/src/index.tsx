import { storage } from '@unbound-app/api';
import type { PluginContext } from '@unbound-app/api/native';
import { settings } from '@unbound-app/settings';

import { registerStatus } from '~/commands';
import { listenToCalls } from '~/flux/listeners';
import { createCallAudio, type CallAudio } from '~/lib/call-audio';
import { tell } from '~/lib/tell';
import { createUnitSwap, openSession } from '~/native/audio';

const CALL_OPTIONS = 'callOptions';

let audio: CallAudio | undefined;

export function start({ native }: PluginContext) {
	const bucket = storage.getBucket();

	audio = createCallAudio({
		session: openSession(native),
		unit: createUnitSwap(native),
		callOptions: {
			get: () => bucket.get<number | undefined>(CALL_OPTIONS, undefined),
			set: (options) => bucket.set(CALL_OPTIONS, options),
		},
		everyCall: () => settings.everyCall,
		tell,
	});

	listenToCalls(audio);
	registerStatus(audio);
}

export function stop() {
	audio?.stop();
	audio = undefined;
}
