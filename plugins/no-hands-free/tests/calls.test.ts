import { commands, logs, startPlugin, stopPlugin, toasts } from '@unbound-app/api/testing';
import { settings } from '@unbound-app/settings';
import { afterEach, describe, expect, mock, setSystemTime, test } from 'bun:test';

import { createPhone, MODES, OPTIONS, type PhoneOptions } from './helpers/iphone';

const SETTLE_MS = 5;

mock.module('~/lib/constants', () => ({ SETTLE_MS, RECORD_MS: 20, PATIENCE_MS: 50 }));

const settled = () => Bun.sleep(SETTLE_MS * 6);
const titles = () => toasts.shown.map(({ title }) => title);

afterEach(() => void setSystemTime());

async function withPlugin(options?: PhoneOptions) {
	const phone = createPhone(options);

	await startPlugin({ native: phone.native });

	return phone;
}

/** A phone whose first call is over, so the plugin knows what Discord asks for in calls. */
async function withUsedPlugin(options?: PhoneOptions) {
	const phone = await withPlugin(options);

	await phone.discord.join();
	await settled();
	await phone.discord.leave();

	return phone;
}

describe('without the plugin', () => {
	test('a call switches AirPods to hands-free, and hanging up is fine', async () => {
		const phone = createPhone();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		await phone.discord.join();
		expect(phone.output()).toBe('BluetoothHFP');
		await phone.discord.leave();
		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});
});

describe('hanging up', () => {
	test.each([false, true])('does not crash Discord (engine first: %p)', async (engineIsFirst) => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await phone.discord.leave({ engineIsFirst });

		expect(phone.isUntouched()).toBe(true);
	});

	test('right after joining does not either', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await phone.discord.leave();
		await settled();

		expect(phone.isUntouched()).toBe(true);
		expect(titles()).toEqual([]);
	});

	test('to join another call works', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await phone.discord.leave();
		await phone.discord.join({ channelId: '2' });
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(titles()).toEqual(['Full quality is on', 'Full quality is on']);
	});
});

describe('after a call', () => {
	const IDLE = { category: 'AVAudioSessionCategorySoloAmbient', mode: MODES.DEFAULT, options: 0 };

	test.each([false, true])(
		'the session is as it was before (engine first: %p)',
		async (engineIsFirst) => {
			const phone = await withPlugin();

			await phone.discord.join();
			await settled();
			await phone.discord.leave({ engineIsFirst });
			await settled();

			expect(phone.state).toMatchObject(IDLE);
		},
	);

	test('it is after a call that went back to hands-free too', async () => {
		const phone = await withPlugin({ refusesA2dp: true });

		await phone.discord.join();
		await settled();
		expect(titles()).toEqual(['Back to hands-free']);
		// Discord's engine never resets it here.
		phone.state.channel = undefined;
		phone.emitCallChange();
		await settled();

		expect(phone.state).toMatchObject(IDLE);
	});

	test('what Discord plays next is left alone', async () => {
		const phone = await withPlugin();
		const video = { category: 'AVAudioSessionCategoryPlayback', mode: MODES.DEFAULT, options: 0 };

		await phone.discord.join();
		await settled();
		await phone.discord.leave({ engineIsFirst: true });
		phone.discord.play();
		await settled();

		expect(phone.state).toMatchObject(video);
	});

	test('a call right after it is not disturbed, and ends the same way', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await phone.discord.leave({ engineIsFirst: true });
		await phone.discord.join({ channelId: '2' });
		await settled();
		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(phone.state.unit).toBe('rioc');

		await phone.discord.leave({ engineIsFirst: true });
		await settled();
		expect(phone.state).toMatchObject(IDLE);
	});

	test('turning the plugin off at once does not leave it set up for a call', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await phone.discord.leave({ engineIsFirst: true });
		await stopPlugin();

		expect(phone.state).toMatchObject(IDLE);
	});
});

describe('with Voice Isolation picked in Control Center', () => {
	test("Krisp stays on, since iOS can't filter these calls", async () => {
		const phone = await withPlugin();

		phone.state.micMode = 'voice_isolation';
		await phone.discord.join();

		expect(phone.state.krisp).toBe(true);
	});

	test('also in a call that went back to hands-free, which has no voice unit either', async () => {
		const phone = await withPlugin({ refusesA2dp: true });

		phone.state.micMode = 'voice_isolation';
		await phone.discord.join();
		await settled();
		expect(titles()).toEqual(['Back to hands-free']);
		await phone.discord.reconnect();

		expect(phone.state.unit).toBe('rioc');
		expect(phone.state.krisp).toBe(true);
	});

	test('calls without headphones still leave it to iOS', async () => {
		const phone = await withPlugin({ headphones: false });

		phone.state.micMode = 'voice_isolation';
		await phone.discord.join();

		expect(phone.state.krisp).toBe(false);
	});

	test('Wide Spectrum keeps every sound in, as the user wants', async () => {
		const phone = await withPlugin();

		phone.state.micMode = 'wide_spectrum';
		await phone.discord.join();

		expect(phone.state.krisp).toBe(false);
	});
});

test("a setup iOS refuses isn't held, so the call still gets Discord's own", async () => {
	const phone = await withUsedPlugin();
	let duringSetup: object = {};

	await settled();
	phone.state.refusals = 1;
	await phone.discord.join({
		configure() {
			phone.discord.configure();
			duringSetup = { ...phone.state };
		},
	});
	expect(duringSetup).toMatchObject({ category: 'AVAudioSessionCategoryPlayAndRecord' });
	await settled();

	expect(phone.output()).toBe('BluetoothA2DPOutput');
	expect(titles().at(-1)).toBe('Full quality is on');
});

test('a setup iOS refuses when the call connects is tried again', async () => {
	const phone = await withPlugin();

	await phone.discord.join({
		configure() {
			phone.state.busy = true;
			phone.discord.configure();
			phone.state.busy = false;
			phone.state.refusals = 1;
		},
	});
	expect(phone.output()).toBe('BluetoothHFP');
	await settled();

	expect(phone.output()).toBe('BluetoothA2DPOutput');
	expect(titles()).toEqual(['Full quality is on']);
});

test('a mic something else chose stays chosen', async () => {
	const phone = await withPlugin();

	phone.state.preferredMic = 'USB mic';
	await phone.discord.join();
	await settled();
	await phone.discord.leave();
	await settled();

	expect(phone.state.preferredMic).toBe('USB mic');
});

describe('with AirPods connected', () => {
	test('a call keeps them in full quality and says to use the iPhone mic', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(phone.state.unit).toBe('rioc');
		expect(titles()).toEqual(['Full quality is on']);
	});

	test('from the second call on, hands-free is never heard', async () => {
		const phone = await withUsedPlugin();

		phone.heard.length = 0;
		await phone.discord.join();
		await settled();
		phone.discord.setMode(MODES.VIDEO_CHAT);
		phone.discord.configure();
		await phone.discord.leave();

		expect(phone.heard).not.toContain('BluetoothHFP');
	});

	test('a Discord that is slow to set up its first call still shows what it asks for', async () => {
		const phone = await withPlugin();

		await phone.discord.join({ configure() {} });
		phone.discord.configure();
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(phone.state.options & OPTIONS.MIX).toBe(OPTIONS.MIX);
	});

	test('it is put back when iOS itself changes the session', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		phone.changeSession(MODES.VOICE_CHAT);

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test.each([
		['plays along with music', OPTIONS.MIX | OPTIONS.HANDS_FREE, OPTIONS.MIX],
		['silences music', OPTIONS.HANDS_FREE, 0],
	])('a Discord that %s still does', async (_what, callOptions, expected) => {
		const phone = await withUsedPlugin({ callOptions });

		await phone.discord.join();
		await settled();

		expect(phone.state.options & OPTIONS.MIX).toBe(expected);
		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('turning cameras on and off changes nothing', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		phone.discord.setMode(MODES.VIDEO_CHAT);
		phone.discord.configure(MODES.VIDEO_CHAT, OPTIONS.HANDS_FREE | OPTIONS.SPEAKER);

		expect(phone.state).toMatchObject({
			mode: MODES.DEFAULT,
			options: OPTIONS.MIX | OPTIONS.A2DP,
		});
	});

	test('it works on connecting when JavaScript was too busy to notice hands-free', async () => {
		const phone = await withPlugin();

		await phone.discord.join({
			configure() {
				phone.state.busy = true;
				phone.discord.configure();
				phone.state.busy = false;
			},
		});

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('it is in time when Discord reports the call through its state alone', async () => {
		const phone = await withPlugin();

		await phone.discord.join({ storeIsLate: true });
		await settled();

		expect(phone.state.unit).toBe('rioc');
		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('a loudspeaker Discord forced while connecting is released', async () => {
		const phone = await withPlugin();

		await phone.discord.join({
			configure() {
				phone.discord.configure();
				phone.discord.forceSpeaker();
			},
		});
		expect(phone.output()).toBe('Speaker');
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('choosing the loudspeaker later is respected, also when the call reconnects', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		phone.discord.forceSpeaker();
		await phone.discord.reconnect();
		await phone.discord.watchStream();
		await settled();

		expect(phone.output()).toBe('Speaker');
		expect(titles()).toEqual(['Full quality is on']);
	});

	test('reconnecting keeps it, without repeating the message', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await phone.discord.reconnect();
		await settled();

		expect(phone.state.unit).toBe('rioc');
		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(titles()).toEqual(['Full quality is on']);
	});
});

describe("where the session can't be locked", () => {
	test('it lasts through a long call full of cameras', async () => {
		const phone = await withPlugin({ lockable: false });
		const start = Date.now();

		await phone.discord.join();
		await settled();

		for (let minute = 1; minute <= 20; minute++) {
			setSystemTime(start + minute * 60_000);
			phone.discord.setMode(minute % 2 ? MODES.VIDEO_CHAT : MODES.VOICE_CHAT);
			expect(phone.output()).toBe('BluetoothA2DPOutput');
		}

		expect(titles()).toEqual(['Full quality is on']);
	});

	test('another part of the app that insists on hands-free wins, with a message', async () => {
		const phone = await withPlugin({ lockable: false });

		await phone.discord.join();
		await settled();

		for (let round = 0; round < 10; round++) phone.discord.configure();

		expect(phone.output()).toBe('BluetoothHFP');
		expect(titles()).toEqual(['Full quality is on', 'Back to hands-free']);
	});
});

describe('outside calls', () => {
	test("voice messages keep the AirPods' mic", async () => {
		const phone = await withPlugin();

		phone.discord.recordVoiceMessage();

		expect(phone.state).toMatchObject({ unit: 'vpio', mode: MODES.VOICE_CHAT });
		expect(phone.output()).toBe('BluetoothHFP');
	});

	test('they do after a call too', async () => {
		const phone = await withUsedPlugin();

		phone.discord.recordVoiceMessage();

		expect(phone.state.unit).toBe('vpio');
		expect(phone.output()).toBe('BluetoothHFP');
	});
});

describe('when it cannot work', () => {
	test('a Discord without the import keeps its own call audio, with one warning', async () => {
		const phone = await withPlugin({ imports: 0 });

		await phone.discord.join();
		await phone.discord.leave();
		await phone.discord.join();
		await settled();

		expect(phone.state.unit).toBe('vpio');
		expect(phone.output()).toBe('BluetoothHFP');
		expect(titles()).toEqual(["This Discord version isn't supported"]);
		expect(logs.entries.filter(({ level }) => level === 'warn')).toHaveLength(1);
	});

	test('AirPods go back to hands-free instead of the call ending up on another speaker', async () => {
		const phone = await withPlugin({ refusesA2dp: true });

		await phone.discord.join();
		expect(phone.output()).toBe('Receiver');
		await settled();

		expect(phone.output()).toBe('BluetoothHFP');
		expect(titles()).toEqual(['Back to hands-free']);

		// Discord has its session back.
		phone.discord.setMode(MODES.VIDEO_CHAT);
		expect(phone.state.mode).toBe(MODES.VIDEO_CHAT);
	});
});

describe('without AirPods at the start', () => {
	test("the call is Discord's own, echo cancelling included", async () => {
		const phone = await withUsedPlugin({ headphones: false });

		await phone.discord.join();
		await settled();

		expect(phone.state).toMatchObject({
			unit: 'vpio',
			mode: MODES.VOICE_CHAT,
			options: OPTIONS.MIX | OPTIONS.HANDS_FREE,
		});
		expect(titles()).toEqual([]);
	});

	test('connecting them mid-call asks to rejoin, and rejoining works', async () => {
		const phone = await withPlugin({ headphones: false });

		await phone.discord.join();
		phone.connectHeadphones();
		expect(phone.output()).toBe('BluetoothHFP');
		expect(titles()).toEqual(['Rejoin for full quality']);

		await phone.discord.leave();
		await phone.discord.join();
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('"Use in every call" covers AirPods that connect mid-call', async () => {
		settings.everyCall = true;
		const phone = await withPlugin({ headphones: false });

		await phone.discord.join();
		await settled();
		expect(phone.state).toMatchObject({ unit: 'rioc', mode: MODES.VOICE_CHAT });
		phone.connectHeadphones();
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(titles()).toEqual(['Full quality is on']);
	});
});

test('"Use in every call" leaves calls without headphones to Discord', async () => {
	settings.everyCall = true;
	const phone = await withUsedPlugin();

	phone.disconnectHeadphones();
	await phone.discord.join();
	await settled();

	expect(phone.state.mode).toBe(MODES.VOICE_CHAT);
});

describe('losing AirPods', () => {
	test('mid-call warns about echo and lets Discord take over', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		phone.disconnectHeadphones();
		phone.discord.setMode(MODES.VIDEO_CHAT);

		expect(titles()).toEqual(['Full quality is on', 'Headphones disconnected']);
		expect(phone.state.mode).toBe(MODES.VIDEO_CHAT);

		phone.connectHeadphones();
		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('the next call is Discord’s own again', async () => {
		const phone = await withUsedPlugin();

		phone.disconnectHeadphones();
		await phone.discord.join();

		expect(phone.state).toMatchObject({ unit: 'vpio', mode: MODES.VOICE_CHAT });
	});
});

describe('turning the plugin on and off', () => {
	test('off mid-call brings hands-free back and leaves nothing behind', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await stopPlugin();

		expect(phone.output()).toBe('BluetoothHFP');
		expect(phone.isUntouched()).toBe(true);
		expect(phone.isWatched()).toBe(false);
		await phone.discord.leave();
	});

	test('on mid-call leaves the call alone and asks to rejoin', async () => {
		const phone = createPhone();

		await phone.discord.join();
		await startPlugin({ native: phone.native });
		phone.discord.setMode(MODES.VIDEO_CHAT);
		await settled();

		expect(phone.isUntouched()).toBe(true);
		expect(phone.state).toMatchObject({
			unit: 'vpio',
			mode: MODES.VIDEO_CHAT,
			options: OPTIONS.MIX | OPTIONS.HANDS_FREE,
		});
		expect(titles()).toEqual(['Rejoin for full quality']);
	});

	test("a reload of Discord's JavaScript mid-call, without a stop, leaves nothing behind", async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		expect(phone.isUntouched()).toBe(false);
		phone.reloadJavaScript();
		await startPlugin({ native: phone.native });

		phone.discord.setMode(MODES.VIDEO_CHAT);
		expect(phone.state.mode).toBe(MODES.VIDEO_CHAT);
	});
});

test('messages can be turned off', async () => {
	settings.notify = false;
	const phone = await withPlugin();

	await phone.discord.join();
	await settled();

	expect(phone.output()).toBe('BluetoothA2DPOutput');
	expect(toasts.shown).toEqual([]);
});

test('/audio-status shows the route and the recording, only to the user', async () => {
	const phone = await withPlugin();

	await phone.discord.join();

	const reply = (await commands.run('audio-status')) as { content: string; ephemeral: boolean };

	expect(reply.ephemeral).toBe(true);

	for (const line of [
		'output: BluetoothA2DPOutput',
		'input: MicrophoneBuiltIn',
		"headphones' mic: not wanted",
		'mic mode: Standard picked, Standard applied',
		'Krisp: on',
		'recording: Bottom mic, 48000 Hz (asked 48000), 21.3 ms (asked 20.0), gain 0.50',
		'session: AVAudioSessionCategoryPlayAndRecord, AVAudioSessionModeDefault, 0x21, held',
		'audio unit swap: on, 1 imports',
	])
		expect(reply.content).toContain(line);
});
