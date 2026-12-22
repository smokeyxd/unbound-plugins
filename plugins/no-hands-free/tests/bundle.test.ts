import { native, toasts } from '@unbound-app/api/testing';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'bun:test';

import { createPhone } from './helpers/iphone';

const BUNDLE = join(import.meta.dir, '../dist/index.js');

type BuiltPlugin = {
	start(context: { native: object }): void;
	stop(): Promise<void>;
	SettingsPanel(): { props: { actions: Record<string, () => Promise<void>> } };
};

// The build turns the settings and i18n modules into `define` and `createLocales`, which the test preset doesn't fake.
const client = {
	...unbound,
	i18n: {
		createLocales: (messages: Record<string, string>) => ({
			messages,
			format: (key: string) => messages[key],
			useMessages: () => messages,
		}),
	},
	storage: {
		...unbound.storage,
		define: ({ properties }: { properties: Record<string, { default: unknown }> }) => ({
			values: Object.fromEntries(
				Object.entries(properties).map(([key, setting]) => [key, setting.default]),
			),
		}),
	},
};

/** Evaluates the built file the way the client does. */
function loadBundle(): BuiltPlugin {
	if (!existsSync(BUNDLE)) throw new Error('Run `bun run build` before the tests.');

	return new Function('unbound', `return ${readFileSync(BUNDLE, 'utf8')}`)(client).__load();
}

/** Starts the built plugin on a simulated iPhone. */
function startBundle(phone: ReturnType<typeof createPhone>): BuiltPlugin {
	const plugin = loadBundle();

	plugin.start({
		native: {
			objc: { ...native.objc.bridge, ...phone.native.objc },
			ffi: phone.native.ffi,
		},
	});

	return plugin;
}

// The other tests run the source. A bundler update once dropped the whole plugin from this file, without an error.
test('the built file keeps AirPods in full quality for a call, and hangs up', async () => {
	const phone = createPhone();
	const plugin = startBundle(phone);

	await phone.discord.join();
	expect(phone.output()).toBe('BluetoothA2DPOutput');

	await Bun.sleep(1600);
	expect(toasts.shown.map(({ title }) => title)).toEqual(['Full quality is on']);

	await phone.discord.leave();
	await plugin.stop();
	expect(phone.isUntouched()).toBe(true);
	expect(phone.isWatched()).toBe(false);
});

test('the button in the built settings tests the mic, and turning the plugin off ends it', async () => {
	const phone = createPhone();
	const plugin = startBundle(phone);
	const test = plugin.SettingsPanel().props.actions['testMic']!();

	await Bun.sleep(1600);
	expect(toasts.shown.map(({ title }) => title)).toEqual(['Getting your mic ready', 'Talk now']);
	expect(phone.state.isRecording).toBe(true);

	await plugin.stop();
	await test;
	expect(phone.recorded).toHaveLength(1);
	expect(phone.state.isRecording).toBe(false);
	expect(phone.isUntouched()).toBe(true);
	expect(phone.isWatched()).toBe(false);
});
