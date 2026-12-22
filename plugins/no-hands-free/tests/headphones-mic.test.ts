import { commands, startPlugin, stopPlugin, toasts } from '@unbound-app/api/testing';
import { settings } from '@unbound-app/settings';
import { beforeEach, describe, expect, mock, test } from 'bun:test';

import { createPhone, OPTIONS, type PhoneOptions } from './helpers/iphone';

const SETTLE_MS = 5;
const WITH_MIC = 'The mic in your headphones is on too.';
const WITHOUT_MIC =
	"iOS doesn't offer the mic in your headphones here. Talk into your iPhone.";

mock.module('~/lib/constants', () => ({ SETTLE_MS, RECORD_MS: 20, PATIENCE_MS: 50 }));

const settled = () => Bun.sleep(SETTLE_MS * 8);
const messages = () => toasts.shown.map(({ content }) => content);

async function joinCall(options: PhoneOptions) {
	const phone = createPhone(options);

	await startPlugin({ native: phone.native });
	await phone.discord.join();
	await settled();

	return phone;
}

beforeEach(() => {
	settings.headphonesMic = true;
});

describe('where iOS offers it', () => {
	test.each(['works', 'waits'] as const)("records from the AirPods in high quality (%s)", async (airPodsMic) => {
		const phone = await joinCall({ airPodsMic });

		expect(phone.recordsWell()).toBe(true);
		expect(messages()).toEqual([WITH_MIC]);
	});

	test('hands-free is never heard from the second call on', async () => {
		const phone = await joinCall({ airPodsMic: 'waits' });

		await phone.discord.leave();
		await settled();
		phone.heard.length = 0;
		await phone.discord.join();
		await settled();

		expect(phone.recordsWell()).toBe(true);
		expect(phone.heard).not.toContain('BluetoothHFP');
	});

	test('it survives iOS reporting the same route again and again', async () => {
		const phone = await joinCall({ airPodsMic: 'works' });

		for (let round = 0; round < 10; round++) phone.repeatRouteChange();

		expect(phone.recordsWell()).toBe(true);
		expect(messages()).toEqual([WITH_MIC]);
	});

	test("/audio-status doesn't take their mic in hands-free for it", async () => {
		const phone = createPhone({ airPodsMic: 'works' });
		const read = async () => ((await commands.run('audio-status')) as { content: string }).content;

		await phone.discord.join();
		await startPlugin({ native: phone.native });
		expect(await read()).toContain("headphones' mic: offered");

		await phone.discord.leave();
		await phone.discord.join();
		await settled();
		expect(await read()).toContain("headphones' mic: on");
	});

	test('it survives Discord setting the session up again and again', async () => {
		const phone = await joinCall({ airPodsMic: 'works' });

		for (let round = 0; round < 10; round++) phone.discord.configure();

		expect(phone.recordsWell()).toBe(true);
		expect(messages()).toEqual([WITH_MIC]);
	});

	test('it is put back when iOS changes the session', async () => {
		const phone = await joinCall({ airPodsMic: 'works' });

		phone.changeSession('AVAudioSessionModeVoiceChat');

		expect(phone.recordsWell()).toBe(true);
	});

	test('AirPods that drop out and come back are the mic again', async () => {
		const phone = await joinCall({ airPodsMic: 'waits' });

		phone.disconnectHeadphones();
		// iOS leaves the mic with the iPhone then, whatever was chosen before.
		phone.state.preferredMic = undefined;
		phone.connectHeadphones();
		await settled();

		expect(phone.recordsWell()).toBe(true);
	});

	test('a loudspeaker the user chose stays, also when the call reconnects', async () => {
		const phone = await joinCall({ airPodsMic: 'waits' });

		phone.discord.forceSpeaker();
		phone.state.preferredMic = undefined;
		await phone.discord.reconnect();
		await settled();

		expect(phone.output()).toBe('Speaker');
		expect(phone.state.preferredMic).toBeUndefined();
	});

	test('nothing of it is left after the call', async () => {
		const phone = await joinCall({ airPodsMic: 'waits' });

		expect(phone.state.preferredMic).toBe('AirPods Pro');
		await phone.discord.leave();

		expect(phone.state.preferredMic).toBeUndefined();
		expect(phone.isUntouched()).toBe(true);
	});

	test('turning the plugin off mid-call leaves nothing of it either', async () => {
		const phone = await joinCall({ airPodsMic: 'waits' });

		await stopPlugin();

		expect(phone.state.preferredMic).toBeUndefined();
		expect(phone.isUntouched()).toBe(true);
		await phone.discord.leave();
	});
});

describe('where iOS does not', () => {
	test.each(['ignored', 'dropped', 'refused'] as const)("the iPhone's mic is used, and the sound stays good (%s)", async (airPodsMic) => {
		const phone = await joinCall({ airPodsMic });

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(messages()).toEqual([WITHOUT_MIC]);

		// Also when Discord has another go.
		phone.discord.configure();
		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('hands-free is not even heard for a moment when iOS refuses to be asked', async () => {
		const phone = await joinCall({ airPodsMic: 'refused' });

		await phone.discord.leave();
		await settled();
		phone.heard.length = 0;
		await phone.discord.join();
		await settled();

		expect(phone.heard).not.toContain('BluetoothHFP');
	});

	test.each(['ignored', 'dropped'] as const)(
		'it is set up once, and as before after the call (%s)',
		async (airPodsMic) => {
			const phone = await joinCall({ airPodsMic });

			await phone.discord.leave();
			await settled();
			phone.state.setups = 0;
			await phone.discord.join();
			await settled();
			await phone.discord.reconnect();
			await settled();
			expect(phone.state.setups).toBe(1);

			await phone.discord.leave({ engineIsFirst: true });
			await settled();
			expect(phone.state.category).toBe('AVAudioSessionCategorySoloAmbient');
		},
	);

	test('an older iOS is never asked', async () => {
		const phone = await joinCall({ isOld: true });

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(phone.state.options & OPTIONS.WELL_RECORDED).toBe(0);
		expect(messages()).toEqual(['Talk into your iPhone. The mic in your headphones is off.']);
	});
});

test('it is only tried when turned on', async () => {
	settings.headphonesMic = false;
	const phone = await joinCall({ airPodsMic: 'works' });

	expect(phone.recordsWell()).toBe(false);
	expect(phone.state.options & OPTIONS.WELL_RECORDED).toBe(0);
	expect(messages()).toEqual(['Talk into your iPhone. The mic in your headphones is off.']);
});
