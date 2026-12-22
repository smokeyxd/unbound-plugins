import { SETTLE_MS } from '~/lib/constants';
import {
	A2DP_PORT,
	allowHandsFree,
	fullQuality,
	HANDS_FREE_PORT,
	hasHeadphones,
	PLAY_AND_RECORD,
} from '~/lib/session';
import type { AudioSession, AudioUnitSwap } from '~/native/audio';

/** What the user is told. */
export type News = 'ON' | 'REJOIN' | 'DISCONNECTED' | 'GAVE_UP' | 'UNSUPPORTED';

type Parts = {
	session: AudioSession;
	unit: AudioUnitSwap;
	/** The session options Discord uses in calls, remembered between launches. */
	callOptions: { get(): number | undefined; set(options: number): void };
	/** Whether calls without detected headphones are changed too. */
	everyCall(): boolean;
	tell(news: News): void;
};

/** Keeps headphones in full quality through calls. */
export type CallAudio = {
	/** Takes note of a call that was running before the plugin. */
	begin(channelId: string | null | undefined): void;
	/** Follows the call the user is in. A new one has to be set before Discord starts its audio. */
	setCall(channelId: string | null | undefined): void;
	/** Checks the call once Discord connected it. */
	connected(): void;
	/** Lines describing the current state, to find out why a call sounds wrong. */
	status(): string[];
	stop(): void;
};

// Hands-free coming back this often in a row means another part of the app insists on it, and wins after a few times.
// Further apart it is ordinary, such as once for each camera turned on where the session can't be held.
const FIGHT_MS = 10_000;
const MAX_REPAIRS = 5;

// AVAudioSessionRouteChangeReasonOldDeviceUnavailable
const DEVICE_GONE = 2;

/**
 * @description Runs calls without hands-free while Bluetooth headphones are connected. A call keeps the audio unit it
 * started with, so the choice is made when it starts and holds until it ends. Outside calls nothing is changed: voice
 * messages are recorded with the same engine and keep the headphones' mic.
 * @param parts The audio session, the audio unit swap, what is remembered, and how to reach the user.
 * @returns The running fix.
 */
export function createCallAudio({ session, unit, callOptions, everyCall, tell }: Parts): CallAudio {
	let calling = false;
	/** This call runs without hands-free. */
	let active = false;
	/** This call was in full quality once. */
	let confirmed = false;
	let headphones = false;
	let unsupported = false;
	let repairs = 0;
	let repairedAt = 0;
	let checks = 0;

	const isFullQuality = () => session.outputs().includes(A2DP_PORT);
	const wait = () => new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS));

	function start() {
		calling = true;
		confirmed = false;
		repairs = 0;
		headphones = hasHeadphones(session.outputs());

		if (!headphones && !everyCall()) return;

		active = unit.enable();

		if (active) {
			const options = callOptions.get();

			if (headphones && options !== undefined) session.hold(fullQuality(options));

			return;
		}

		if (unsupported) return;

		unsupported = true;
		logger.warn('Full quality skipped: this Discord finds its audio unit another way.');
		tell('UNSUPPORTED');
	}

	function end() {
		calling = false;
		active = false;
		session.release();
		unit.disable();
	}

	/** Puts the session in full quality. The first call ever has to show what else Discord asks for, so it waits for that. */
	function takeOver() {
		let options = callOptions.get();

		if (options === undefined) {
			const current = session.read();

			if (current.category !== PLAY_AND_RECORD) return;

			({ options } = current);
			callOptions.set(options);
		}

		session.hold(fullQuality(options));
	}

	function giveUp() {
		active = false;
		logger.warn(`Gave up on this call: sound went to ${session.outputs().join(', ')}.`);
		session.release();
		session.write(allowHandsFree(session.read()));
		tell('GAVE_UP');
	}

	function repair() {
		const now = Date.now();

		repairs = now - repairedAt < FIGHT_MS ? repairs + 1 : 1;
		repairedAt = now;

		if (repairs > MAX_REPAIRS) giveUp();
		else takeOver();
	}

	async function check() {
		const current = ++checks;
		const isOver = () => current !== checks || !active || !headphones;

		if (isOver()) return;

		takeOver();

		// From here on the loudspeaker is the user's choice, so reconnecting leaves it alone.
		if (confirmed) return;

		await wait();

		if (isOver()) return;

		if (!isFullQuality()) {
			// Discord forces the loudspeaker when a call starts while the headphones are still switching.
			session.releaseSpeaker();
			takeOver();
			await wait();

			if (isOver()) return;
		}

		if (!isFullQuality()) return giveUp();

		confirmed = true;
		tell('ON');
	}

	const runCheck = () =>
		void check().catch((error: unknown) => logger.error('Failed to check the call:', error));

	function routeChanged(reason: number) {
		if (!calling) return;

		const outputs = session.outputs();
		const had = headphones;

		// Choosing the loudspeaker leaves the headphones connected; only losing them counts.
		headphones = hasHeadphones(outputs) || (had && reason !== DEVICE_GONE);

		if (!active) {
			if (!had && headphones && !unsupported) tell('REJOIN');
		} else if (had && !headphones) {
			session.release();
			tell('DISCONNECTED');
		} else if (!had && headphones) {
			runCheck();
		} else if (outputs.includes(HANDS_FREE_PORT)) {
			repair();
		}
	}

	const stopWatching = session.onRouteChange(routeChanged);

	return {
		begin(channelId) {
			calling = Boolean(channelId);
			headphones = calling && hasHeadphones(session.outputs());

			if (headphones) tell('REJOIN');
		},

		setCall(channelId) {
			if (Boolean(channelId) === calling) return;

			if (channelId) start();
			else end();
		},

		connected: runCheck,

		status() {
			const { category, mode, options } = session.read();
			const outputs = session.outputs();

			return [
				`version: ${addon.version}`,
				`full quality: ${active ? 'on' : 'off'}${calling ? '' : ' (no call)'}`,
				`headphones: ${hasHeadphones(outputs) || headphones ? 'found' : 'not found'}`,
				`output: ${outputs.join(', ') || 'none'}`,
				`input: ${session.inputs().join(', ') || 'none'}`,
				`recording: ${session.recording()}`,
				`session: ${category}, ${mode}, 0x${options.toString(16)}${session.isHeld() ? ', held' : ''}`,
				`audio unit swap: ${unit.imports() ? `on, ${unit.imports()} imports` : 'off'}`,
				`repairs: ${repairs}`,
			];
		},

		stop() {
			const wasActive = active;

			stopWatching();
			end();

			if (wasActive) session.write(allowHandsFree(session.read()));
		},
	};
}
