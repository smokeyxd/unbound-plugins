import { commands, logs, startPlugin, stopPlugin, toasts } from '@unbound-app/api/testing';
import { settings } from '@unbound-app/settings';
import { afterEach, describe, expect, mock, setSystemTime, test } from 'bun:test';

import { createPhone, MODES, OPTIONS, type PhoneOptions } from './helpers/iphone';

const SETTLE_MS = 5;

mock.module('~/lib/constants', () => ({ SETTLE_MS }));

const settled = () => Bun.sleep(SETTLE_MS * 6);
const titles = () => toasts.shown.map(({ title }) => title);

afterEach(() => void setSystemTime());

async function withPlugin(options?: PhoneOptions) {
	const phone = createPhone(options);

	await startPlugin({ native: phone.native });

	return phone;
}

describe('without the plugin', () => {
	test('a call switches AirPods to hands-free', async () => {
		const phone = createPhone();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		await phone.discord.join();
		expect(phone.output()).toBe('BluetoothHFP');
	});
});

describe('with AirPods connected', () => {
	test('a call keeps them in full quality and says to use the iPhone mic', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(phone.state.unit).toBe('rioc');
		expect(phone.state.options & OPTIONS.MIX).toBe(OPTIONS.MIX);
		expect(titles()).toEqual(['Full quality is on']);
	});

	test('it is right from the first moment, not after a correction', async () => {
		const phone = await withPlugin();
		const heard: string[] = [];

		await phone.discord.join({
			configure() {
				phone.discord.configure();
				heard.push(phone.output());
			},
		});

		expect(heard).toEqual(['BluetoothA2DPOutput']);
	});

	test('turning cameras on and off keeps it', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		phone.discord.setMode(MODES.VIDEO_CHAT);
		expect(phone.output()).toBe('BluetoothA2DPOutput');
		phone.discord.setMode(MODES.VOICE_CHAT);
		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('it holds when Discord prefers the loudspeaker', async () => {
		const phone = await withPlugin();

		await phone.discord.join({
			configure: () =>
				phone.discord.configure(MODES.VIDEO_CHAT, OPTIONS.HANDS_FREE | OPTIONS.SPEAKER),
		});

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('it is corrected on connecting when JavaScript was too busy to notice anything', async () => {
		const phone = await withPlugin();

		await phone.discord.join({ configure: () => phone.discord.configureUnseen() });

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('it is in time when Discord reports the call through its state alone', async () => {
		const phone = await withPlugin();

		await phone.discord.join({ storeIsLate: true });

		expect(phone.state.unit).toBe('rioc');
		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('it works on a device where nothing can be hooked', async () => {
		const phone = await withPlugin({ hookable: false });

		await phone.discord.join();
		await settled();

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

	test('a later setup that slips through is corrected', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		phone.discord.configureUnseen({ noticed: true });

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('it lasts through a long call full of cameras, also where nothing can be hooked', async () => {
		const phone = await withPlugin({ hookable: false });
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

	test('the next call works too', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await phone.discord.leave();
		await phone.discord.join();
		await settled();

		expect(phone.output()).toBe('BluetoothA2DPOutput');
		expect(titles()).toEqual(['Full quality is on', 'Full quality is on']);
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
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await phone.discord.leave();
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

	test('another part of the app that insists on hands-free wins, with a message', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();

		for (let round = 0; round < 10; round++) phone.discord.configureUnseen({ noticed: true });

		expect(phone.output()).toBe('BluetoothHFP');
		expect(titles()).toEqual(['Full quality is on', 'Back to hands-free']);
	});

	test('AirPods go back to hands-free instead of the call ending up on another speaker', async () => {
		const phone = await withPlugin({ refusesA2dp: true });

		await phone.discord.join();
		expect(phone.output()).toBe('Receiver');
		await settled();

		expect(phone.output()).toBe('BluetoothHFP');
		expect(titles()).toEqual(['Back to hands-free']);
	});
});

describe('without AirPods at the start', () => {
	test("the call is Discord's own, echo cancelling included", async () => {
		const phone = await withPlugin({ headphones: false });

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
		expect(phone.state.unit).toBe('rioc');
		phone.connectHeadphones();
		expect(phone.output()).toBe('BluetoothA2DPOutput');
		phone.discord.configure(MODES.VIDEO_CHAT, OPTIONS.HANDS_FREE | OPTIONS.SPEAKER);

		expect(phone.output()).toBe('BluetoothA2DPOutput');
	});

	test('"Use in every call" leaves the loudspeaker on when Discord asks for it', async () => {
		settings.everyCall = true;
		const phone = await withPlugin({ headphones: false });

		await phone.discord.join({
			configure: () =>
				phone.discord.configure(MODES.VIDEO_CHAT, OPTIONS.HANDS_FREE | OPTIONS.SPEAKER),
		});
		await settled();

		expect(phone.output()).toBe('Speaker');
		expect(titles()).toEqual([]);
	});
});

describe('losing AirPods', () => {
	test('mid-call warns about echo, and the next call is Discord’s own again', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		phone.disconnectHeadphones();
		expect(titles()).toEqual(['Full quality is on', 'Headphones disconnected']);

		await phone.discord.leave();
		await phone.discord.join();

		expect(phone.state.unit).toBe('vpio');
	});
});

describe('turning the plugin on and off', () => {
	test('off mid-call brings hands-free back and leaves nothing behind', async () => {
		const phone = await withPlugin();

		await phone.discord.join();
		await settled();
		await stopPlugin();

		expect(phone.output()).toBe('BluetoothHFP');
		expect(phone.isImportUntouched()).toBe(true);
		expect(phone.isWatched()).toBe(false);
	});

	test('on mid-call leaves the call alone and asks to rejoin', async () => {
		const phone = createPhone();

		await phone.discord.join();
		await startPlugin({ native: phone.native });
		phone.discord.setMode(MODES.VIDEO_CHAT);
		await settled();

		expect(phone.isImportUntouched()).toBe(true);
		expect(phone.state).toMatchObject({
			unit: 'vpio',
			mode: MODES.VIDEO_CHAT,
			options: OPTIONS.MIX | OPTIONS.HANDS_FREE,
		});
		expect(titles()).toEqual(['Rejoin for full quality']);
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

test('/audio-status shows the route, only to the user', async () => {
	const phone = await withPlugin();

	await phone.discord.join();

	const reply = await commands.run('audio-status');

	expect(reply).toMatchObject({ ephemeral: true });
	expect((reply as { content: string }).content).toContain('output: BluetoothA2DPOutput');
	expect((reply as { content: string }).content).toContain('input: MicrophoneBuiltIn');
	expect((reply as { content: string }).content).toContain('audio unit swap: on, 1 imports');
});
