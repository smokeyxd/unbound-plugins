import { SETTLE_MS } from '~/lib/constants';
import {
	A2DP_PORT,
	allowHandsFree,
	fullQuality,
	HANDS_FREE_PORT,
	hasHeadphones,
	PLAY_AND_RECORD,
	PLAYBACK,
	type SessionConfig,
} from '~/lib/session';
import { wait } from '~/lib/wait';
import type { AudioSession, AudioUnitSwap } from '~/native/audio';

/** What the user is told. */
export type News =
	| 'ON'
	| 'ON_WITH_MIC'
	| 'ON_WITHOUT_MIC'
	| 'REJOIN'
	| 'DISCONNECTED'
	| 'GAVE_UP'
	| 'UNSUPPORTED';

type Parts = {
	session: AudioSession;
	unit: AudioUnitSwap;
	/** The session options Discord uses in calls, remembered between launches. */
	callOptions: { get(): number | undefined; set(options: number): void };
	/** Whether calls without detected headphones are changed too. */
	everyCall(): boolean;
	/** Whether to try the headphones' own mic. */
	headphonesMic(): boolean;
	tell(news: News): void;
};

/** The audio of a call, lent to a mic test. */
export type Rehearsal = {
	/** Waits for what a call does once it is connected. Something has to be recording. */
	settle(): Promise<void>;
	/** The mic in use, and whether the headphones' mic was asked for in vain. */
	mic(): { name: string; isSecondChoice: boolean };
	/** Stops recording for good, and lets a recording play over headphones or the loudspeaker. */
	listen(): void;
	/** Whether a real call began, which has the audio from then on. */
	isOver(): boolean;
};

/** Keeps headphones in full quality through calls. */
export type CallAudio = {
	/** Takes note of a call that was running before the plugin. */
	begin(channelId: string | null | undefined): void;
	/** Follows the call the user is in. A new one has to be set before Discord starts its audio. */
	setCall(channelId: string | null | undefined): void;
	/** Checks the call once Discord connected it. */
	connected(): void;
	/** Whether there is a call. */
	isCalling(): boolean;
	/** Whether the current call, or mic test, does without Apple's voice unit. */
	isPlain(): boolean;
	/** Runs a mic test with the audio a call would have. Returns `false`, running nothing, during a call. */
	rehearse(test: (rehearsal: Rehearsal) => Promise<void>): Promise<boolean>;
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
export function createCallAudio({
	session,
	unit,
	callOptions,
	everyCall,
	headphonesMic,
	tell,
}: Parts): CallAudio {
	let calling = false;
	/** What is running is a mic test, not a call. */
	let rehearsing = false;
	/** This call runs without hands-free. */
	let active = false;
	/** This call was in full quality once. */
	let confirmed = false;
	let headphones = false;
	/** The user wants the headphones' mic, and this iOS knows how. */
	let wantsMic = false;
	/** The session still asks for it. */
	let asksForMic = false;
	let unsupported = false;
	let repairs = 0;
	let repairedAt = 0;
	let checks = 0;
	let turns = 0;
	/** How the session was before the call. */
	let before: SessionConfig | undefined;

	const isMicOn = () => session.headphonesMic() === 'on';
	// With its mic on, iOS calls a headset hands-free in either quality.
	const isFullQuality = () => session.outputs().includes(A2DP_PORT) || isMicOn();
	const say = (news: News) => {
		if (!rehearsing) tell(news);
	};

	function letGo() {
		active = false;
		session.forgetMic();
		session.release();
		unit.disable();
	}

	/** Puts the session back to how it was before the call, unless Discord changed it since. */
	function restore() {
		if (before && session.isUnchanged()) session.write(before);
	}

	function start() {
		// A mic test may still have the audio.
		letGo();
		turns++;
		calling = true;
		confirmed = false;
		repairs = 0;
		headphones = hasHeadphones(session.outputs());

		// Right after another call, the session may still be the plugin's.
		if (!before || !session.isUnchanged()) before = session.read();

		const isWanted = headphones || everyCall();

		wantsMic = isWanted && headphonesMic() && session.canAskForMic();
		asksForMic = wantsMic;

		if (!isWanted) return;

		active = unit.enable();

		if (active) {
			if (headphones && callOptions.get() !== undefined) takeOver();

			return;
		}

		if (unsupported) return;

		unsupported = true;
		logger.warn('Full quality skipped: this Discord finds its audio unit another way.');
		say('UNSUPPORTED');
	}

	function end() {
		calling = false;
		letGo();
		void tidyUp(++turns).catch((error: unknown) =>
			logger.error('Failed to put the audio session back:', error),
		);
	}

	/**
	 * Discord ends its audio on its own thread, before or after JavaScript hears that the call is over. If it was first,
	 * the session was still held and ignored it, and would stay set up for a call.
	 */
	async function tidyUp(turn: number) {
		await wait(SETTLE_MS);

		if (turn === turns) restore();
	}

	/** Puts the session in full quality. The first call ever has to show what else Discord asks for, so it waits for that. */
	function takeOver() {
		let options = callOptions.get();

		if (options === undefined) {
			const current = session.read();

			if (current.category !== PLAY_AND_RECORD) return;

			({ options } = current);

			// A recording may allow other things than a call.
			if (!rehearsing) callOptions.set(options);
		}

		if (session.hold(fullQuality(options, asksForMic)) || !asksForMic) return;

		// iOS is meant to ignore a mic it doesn't offer. This is for when it refuses instead.
		asksForMic = false;
		session.hold(fullQuality(options));
	}

	function giveUp() {
		active = false;
		logger.warn(`Gave up on this call: sound went to ${session.outputs().join(', ')}.`);
		session.release();
		session.write(allowHandsFree(session.read()));
		say('GAVE_UP');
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
		await wait(SETTLE_MS);

		if (isOver()) return;

		// Also after headphones came back: iOS then leaves the mic with the iPhone.
		if (asksForMic && hasHeadphones(session.outputs()) && session.headphonesMic() === 'offered') {
			session.chooseHeadphonesMic();
			await wait(SETTLE_MS);

			if (isOver()) return;
		}

		// From here on the loudspeaker is the user's choice, so reconnecting leaves it alone.
		if (confirmed) return;

		if (!isFullQuality()) {
			// Discord forces the loudspeaker when a call starts while the headphones are still switching.
			session.releaseSpeaker();
			asksForMic = false;
			takeOver();
			await wait(SETTLE_MS);

			if (isOver()) return;
		}

		if (!isFullQuality()) return giveUp();

		confirmed = true;

		if (wantsMic) say(isMicOn() ? 'ON_WITH_MIC' : 'ON_WITHOUT_MIC');
		else say('ON');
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
			if (!had && headphones && !unsupported) say('REJOIN');
		} else if (had && !headphones) {
			session.release();
			say('DISCONNECTED');
		} else if (!had && headphones) {
			runCheck();
		} else if (outputs.includes(HANDS_FREE_PORT)) {
			// The plugin's own setup leads there only for the headphones' mic in high quality.
			if (!asksForMic || !session.isUnchanged()) repair();
		}
	}

	const stopWatching = session.onRouteChange(routeChanged);

	return {
		begin(channelId) {
			calling = Boolean(channelId);
			headphones = calling && hasHeadphones(session.outputs());

			if (headphones) say('REJOIN');
		},

		setCall(channelId) {
			const isCall = Boolean(channelId);

			if (isCall === (calling && !rehearsing)) return;

			rehearsing = false;

			if (isCall) start();
			else end();
		},

		connected: runCheck,
		isCalling: () => calling && !rehearsing,
		isPlain: () => unit.imports() > 0,

		async rehearse(test) {
			if (calling) return false;

			rehearsing = true;
			start();

			try {
				await test({
					settle: check,
					mic: () => ({ name: session.micName(), isSecondChoice: wantsMic && !isMicOn() }),
					listen: () => void session.hold(PLAYBACK),
					isOver: () => !rehearsing,
				});
			} finally {
				if (rehearsing) {
					rehearsing = false;
					end();
				}
			}

			return true;
		},

		status() {
			const { category, mode, options } = session.read();
			const outputs = session.outputs();

			return [
				`version: ${addon.version}`,
				`full quality: ${active ? 'on' : 'off'}${calling ? '' : ' (no call)'}`,
				`headphones: ${hasHeadphones(outputs) || headphones ? 'found' : 'not found'}`,
				`output: ${outputs.join(', ') || 'none'}`,
				`input: ${session.inputs().join(', ') || 'none'}`,
				`headphones' mic: ${headphonesMic() ? session.headphonesMic() : 'not wanted'}`,
				`recording: ${session.recording()}`,
				`mic mode: ${session.micMode()}`,
				`session: ${category}, ${mode}, 0x${options.toString(16)}${session.isHeld() ? ', held' : ''}`,
				`audio unit swap: ${unit.imports() ? `on, ${unit.imports()} imports` : 'off'}`,
				`repairs: ${repairs}`,
			];
		},

		stop() {
			const wasActive = active;

			stopWatching();
			rehearsing = false;
			calling = false;
			turns++;
			letGo();

			// A call that goes on keeps the plain audio unit, so it gets hands-free back in the default mode.
			if (wasActive) session.write(allowHandsFree(session.read()));
			else restore();
		},
	};
}
