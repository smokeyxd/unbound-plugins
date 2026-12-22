// Tests the audio session setups.

import { describe, expect, test } from 'bun:test';

import { allowHandsFree, fullQuality } from '~/lib/session';

const PLAY_AND_RECORD = 'AVAudioSessionCategoryPlayAndRecord';
const DEFAULT = 'AVAudioSessionModeDefault';

describe('fullQuality', () => {
	test('swaps hands-free and the speaker option for A2DP', () => {
		expect(fullQuality(0xc)).toEqual({ category: PLAY_AND_RECORD, mode: DEFAULT, options: 0x20 });
	});

	test("keeps Discord's other options", () => {
		expect(fullQuality(0x5).options).toBe(0x21);
	});

	test("asks for the headphones' mic only when told to, whatever was asked before", () => {
		expect(fullQuality(0x5, true).options).toBe(0x80021);
		expect(fullQuality(0x80021).options).toBe(0x21);
	});
});

describe('allowHandsFree', () => {
	test('adds hands-free to a recording session only', () => {
		const call = { category: PLAY_AND_RECORD, mode: DEFAULT, options: 0x21 };
		const idle = { category: 'AVAudioSessionCategoryAmbient', mode: DEFAULT, options: 0 };

		expect(allowHandsFree(call).options).toBe(0x25);
		expect(allowHandsFree(idle)).toEqual(idle);
	});
});
