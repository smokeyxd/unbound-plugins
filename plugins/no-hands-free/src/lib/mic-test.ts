import type { Recorder } from '~/flux/recorder';
import type { CallAudio, Rehearsal } from '~/lib/call-audio';
import { RECORD_MS, SETTLE_MS } from '~/lib/constants';
import { wait } from '~/lib/wait';
import type { Player } from '~/native/audio';

/** What the user is told during a mic test. */
export type TestNews =
	| { step: 'PREPARING' | 'TALK' | 'TEST_IN_CALL' | 'TEST_FAILED' }
	| { step: 'PLAYING'; mic: string; isSecondChoice: boolean };

type Parts = {
	audio: CallAudio;
	recorder: Recorder;
	player: Player;
	tell(news: TestNews): void;
};

/** Lets the user hear themselves. */
export type MicTest = {
	/** Runs the test, unless it is running. */
	run(): Promise<void>;
	/** Resolves once no test is running. Taking the audio away, with `audio.stop()`, makes one end early. */
	ended(): Promise<void>;
};

// How often to look whether a call began.
const STEP_MS = 100;
// Bluetooth plays a moment behind.
const TAIL_MS = 400;

/**
 * @description Creates a mic test: it records a few seconds the way a call would, and plays them back. A call that begins
 * in the meantime ends it.
 * @param parts The audio of calls, Discord's recorder, a player, and how to reach the user.
 * @returns The test.
 */
export function createMicTest({ audio, recorder, player, tell }: Parts): MicTest {
	let current: Promise<void> | undefined;

	async function waitUnlessOver(ms: number, rehearsal: Rehearsal) {
		const end = Date.now() + ms;

		while (Date.now() < end && !rehearsal.isOver())
			await wait(Math.min(STEP_MS, end - Date.now()));
	}

	async function record(rehearsal: Rehearsal) {
		await recorder.start();

		const startedAt = Date.now();
		let file: string | undefined;
		let mic = rehearsal.mic();
		let talkedAt = startedAt;

		try {
			await rehearsal.settle();

			if (!rehearsal.isOver()) {
				tell({ step: 'TALK' });
				talkedAt = Date.now();
				await waitUnlessOver(RECORD_MS, rehearsal);
				mic = rehearsal.mic();
			}
		} finally {
			file = await recorder.stop();
		}

		if (!file) throw new Error("Discord didn't hand over its recording.");

		// What was recorded while iOS was still switching isn't part of the test.
		return { file, mic, skipMs: talkedAt - startedAt };
	}

	async function test(rehearsal: Rehearsal) {
		const { file, mic, skipMs } = await record(rehearsal);

		try {
			// Discord ends its audio in the background, which would end what plays too.
			await waitUnlessOver(SETTLE_MS, rehearsal);

			if (rehearsal.isOver()) return;

			rehearsal.listen();

			const length = player.play(file, skipMs);

			tell({ step: 'PLAYING', mic: mic.name, isSecondChoice: mic.isSecondChoice });
			await waitUnlessOver(length + TAIL_MS, rehearsal);
		} finally {
			player.stop();
			player.discard(file);
		}
	}

	async function run() {
		try {
			if (!audio.isCalling()) tell({ step: 'PREPARING' });
			if (!(await audio.rehearse(test))) tell({ step: 'TEST_IN_CALL' });
		} catch (error) {
			logger.error('Failed to test the mic:', error);
			tell({ step: 'TEST_FAILED' });
		} finally {
			current = undefined;
		}
	}

	return {
		run: () => (current ??= run()),
		ended: async () => current,
	};
}
