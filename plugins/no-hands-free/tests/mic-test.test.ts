// Tests the "Test your mic" button.

import { logs, startPlugin, stopPlugin, toasts } from '@unbound-app/api/testing';
import { settings } from '@unbound-app/settings';
import { describe, expect, mock, test } from 'bun:test';

import { testMic } from '~/actions';

import { createPhone, type PhoneOptions } from './helpers/iphone';
import { createOgg, packet20, readCaf } from './helpers/ogg';

const SETTLE_MS = 5;
const RECORD_MS = 40;

mock.module('~/lib/constants', () => ({ SETTLE_MS, RECORD_MS, PATIENCE_MS: 50 }));

const settled = () => Bun.sleep(SETTLE_MS * 6);
const titles = () => toasts.shown.map(({ title }) => title);
const recording = createOgg([Array.from({ length: 50 }, (_, index) => packet20(40, index))]);

async function withPlugin(options?: PhoneOptions) {
	const phone = createPhone({ recording, ...options });

	await startPlugin({ native: phone.native });

	return phone;
}

async function until(isTrue: () => boolean) {
	while (!isTrue()) await Bun.sleep(1);
}

test('records with the iPhone, like a call does, and plays it over AirPods in full quality', async () => {
	const phone = await withPlugin();

	await testMic();

	expect(phone.recorded).toEqual([{ unit: 'rioc', mic: 'iPhone Microphone', krisp: true }]);
	expect(phone.played.map(({ output }) => output)).toEqual(['BluetoothA2DPOutput']);
	expect(titles()).toEqual([
		'Getting your mic ready',
		'Talk now',
		'This is how you sound in calls',
	]);
	expect(toasts.shown.at(-1)?.content).toBe('Recorded with: iPhone Microphone.');
});

test('plays only what came after "Talk now", and keeps no recording', async () => {
	const phone = await withPlugin();

	await testMic();

	const { packets } = readCaf(phone.played[0]!.data);

	expect(packets.length).toBeGreaterThan(40);
	expect(packets.length).toBeLessThan(50);
	expect(packets.at(-1)!.bytes).toEqual(packet20(40, 49));
	expect(phone.files.size).toBe(0);
});

test('puts everything back afterwards', async () => {
	const phone = await withPlugin();
	const { category, mode, options } = phone.state;

	await testMic();
	await settled();

	expect(phone.isUntouched()).toBe(true);
	expect(phone.state).toMatchObject({ category, mode, options });
});

test.each([false, true])(
	"without headphones it tests Discord's own audio, over the loudspeaker (session left behind: %p)",
	async (leavesSession) => {
		const phone = await withPlugin({ headphones: false, leavesSession });

		await testMic();

		expect(phone.recorded).toEqual([{ unit: 'vpio', mic: 'iPhone Microphone', krisp: true }]);
		expect(phone.played.map(({ output }) => output)).toEqual(['Speaker']);
	},
);

test("shows whether the AirPods' mic works", async () => {
	settings.headphonesMic = true;
	const phone = await withPlugin({ airPodsMic: 'waits' });

	await testMic();

	expect(phone.recorded[0]!.mic).toBe('AirPods Pro');
	expect(toasts.shown.at(-1)?.content).toBe('Recorded with: AirPods Pro.');
});

test("without headphones it doesn't miss their mic, also after a call with it", async () => {
	settings.headphonesMic = true;
	const phone = await withPlugin({ airPodsMic: 'waits' });

	await phone.discord.join();
	await settled();
	await phone.discord.leave();
	phone.disconnectHeadphones();
	await testMic();

	expect(toasts.shown.at(-1)?.content).toBe('Recorded with: iPhone Microphone.');
});

test("says so when iOS doesn't offer it", async () => {
	settings.headphonesMic = true;
	await withPlugin({ airPodsMic: 'ignored' });

	await testMic();

	expect(toasts.shown.at(-1)?.content).toBe(
		"Recorded with: iPhone Microphone. iOS doesn't offer the mic in your headphones here.",
	);
});

test('works with messages turned off, since the user asked for it', async () => {
	settings.notify = false;
	await withPlugin();

	await testMic();

	expect(titles()).toContain('This is how you sound in calls');
});

test('a second tap while it runs does nothing', async () => {
	const phone = await withPlugin();

	await Promise.all([testMic(), testMic()]);

	expect(phone.recorded).toHaveLength(1);
});

test('does not teach the plugin what Discord allows in calls', async () => {
	const phone = await withPlugin({ callOptions: 0x4 });

	await testMic();
	await settled();

	expect(unbound.storage.getBucket().get('callOptions', 'nothing')).toBe('nothing');
	expect(phone.isUntouched()).toBe(true);
});

describe('and calls', () => {
	test('during a call it only asks to leave', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await testMic();

		expect(phone.recorded).toEqual([]);
		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(titles()).toEqual(['Full quality is on', 'Leave your call first']);
	});

	test.each(['Getting your mic ready', 'Talk now', 'This is how you sound in calls'])(
		'a call that begins at "%s" gets the audio, and the test ends',
		async (title) => {
			const phone = await withPlugin();
			const running = testMic();

			await until(() => titles().includes(title));
			await phone.discord.join();
			await running;
			expect(phone.playing.size).toBe(0);
			await settled();

			expect(phone.output()).toBe('BluetoothA2DPOutput');
			expect(phone.state).toMatchObject({
				unit: 'rioc',
				category: 'AVAudioSessionCategoryPlayAndRecord',
			});
			expect(titles().at(-1)).toBe('Full quality is on');
			expect(phone.files.size).toBe(0);

			await phone.discord.leave({ engineIsFirst: true });
			await settled();
			expect(phone.isUntouched()).toBe(true);
			expect(phone.state.category).toBe('AVAudioSessionCategorySoloAmbient');
		},
	);
});

describe('when it fails', () => {
	test('Discord starting too late is told to stop', async () => {
		const phone = await withPlugin({ recordingFails: 'to start in time' });

		await testMic();
		expect(titles().at(-1)).toBe("The mic test didn't work");
		await Bun.sleep(60);

		expect(phone.recorded).toHaveLength(1);
		expect(phone.state.isRecording).toBe(false);
	});

	test.each(['to start', 'to end', 'to play'] as const)(
		'%s, it says so and puts everything back',
		async (recordingFails) => {
			const phone = await withPlugin({ recordingFails });

			await testMic();
			await settled();

			expect(titles().at(-1)).toBe("The mic test didn't work");
			expect(logs.entries.some(({ level }) => level === 'error')).toBe(true);
			expect(phone.isUntouched()).toBe(true);
			expect(phone.state.category).toBe('AVAudioSessionCategorySoloAmbient');
			expect(phone.files.size).toBe(0);

			await testMic();
			expect(titles().filter((title) => title === 'Getting your mic ready')).toHaveLength(2);
		},
	);
});

test('turning the plugin off meanwhile leaves nothing behind', async () => {
	const phone = await withPlugin();
	const running = testMic();

	await until(() => titles().includes('Talk now'));
	await stopPlugin();
	await running;
	await settled();

	expect(phone.isUntouched()).toBe(true);
	expect(phone.files.size).toBe(0);
});
