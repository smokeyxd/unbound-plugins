// Starts and stops the plugin.
// Exports: start, stop

import { storage } from '@unbound-app/api';
import type { PluginContext } from '@unbound-app/api/native';
import { settings } from '@unbound-app/settings';

import { registerStatus } from '~/commands';
import { listenToCalls } from '~/flux/listeners';
import { recorder } from '~/flux/recorder';
import { createCallAudio, type CallAudio } from '~/lib/call-audio';
import { createMicTest } from '~/lib/mic-test';
import { running } from '~/lib/running';
import { tell, tellTest } from '~/lib/tell';
import { createUnitSwap, openPlayer, openSession } from '~/native/audio';
import { patchMicMode } from '~/patches';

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
		headphonesMic: () => settings.headphonesMic,
		tell,
	});
	running.micTest = createMicTest({
		audio,
		recorder,
		player: openPlayer(native),
		tell: tellTest,
	});

	listenToCalls(audio);
	patchMicMode(audio);
	registerStatus(audio);
}

export async function stop() {
	const { micTest } = running;

	audio?.stop();
	audio = undefined;
	running.micTest = undefined;

	// Otherwise Discord would keep recording.
	await micTest?.ended();
}
