import { describe, expect, test } from 'bun:test';

import { allowHandsFree, fullQuality } from '~/lib/session';

const PLAY_AND_RECORD = 'AVAudioSessionCategoryPlayAndRecord';

describe('fullQuality', () => {
	test('swaps hands-free for A2DP and leaves call mode', () => {
		expect(
			fullQuality(
				{ category: PLAY_AND_RECORD, mode: 'AVAudioSessionModeVoiceChat', options: 0x5 },
				true,
			),
		).toEqual({ category: PLAY_AND_RECORD, mode: 'AVAudioSessionModeDefault', options: 0x21 });
	});

	test('drops the speaker option only while headphones are connected', () => {
		const asked = { category: PLAY_AND_RECORD, options: 0xc };

		expect(fullQuality(asked, true).options).toBe(0x20);
		expect(fullQuality(asked, false).options).toBe(0x28);
	});

	test('keeps modes and categories that never use hands-free', () => {
		const stage = { category: PLAY_AND_RECORD, mode: 'AVAudioSessionModeSpokenAudio', options: 0x20 };
		const music = { category: 'AVAudioSessionCategoryPlayback', mode: 'AVAudioSessionModeDefault', options: 0x1 };

		expect(fullQuality(stage, true)).toEqual(stage);
		expect(fullQuality(music, true)).toEqual(music);
	});

	test('adds nothing to a setup that gives only a mode', () => {
		expect(fullQuality({ mode: 'AVAudioSessionModeVideoChat' }, true)).toEqual({
			mode: 'AVAudioSessionModeDefault',
		});
	});
});

describe('allowHandsFree', () => {
	test('adds hands-free to a recording session only', () => {
		const call = { category: PLAY_AND_RECORD, mode: 'AVAudioSessionModeDefault', options: 0x21 };
		const idle = { category: 'AVAudioSessionCategoryAmbient', mode: 'AVAudioSessionModeDefault', options: 0 };

		expect(allowHandsFree(call).options).toBe(0x25);
		expect(allowHandsFree(idle)).toEqual(idle);
	});
});
