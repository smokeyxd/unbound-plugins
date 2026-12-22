// Keeps headphones in full quality during a call, and puts everything back afterwards.
// Exports: createCallAudio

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
	callOptions: { get(): number | undefined; set(options: number): void };
	everyCall(): boolean;
	headphonesMic(): boolean;
	tell(news: News): void;
};

export type Rehearsal = {
	settle(): Promise<void>;
	mic(): { name: string; isSecondChoice: boolean };
	listen(): void;
	isOver(): boolean;
};

export type CallAudio = {
	begin(channelId: string | null | undefined): void;
	setCall(channelId: string | null | undefined): void;
	connected(): void;
	isCalling(): boolean;
	isPlain(): boolean;
	rehearse(test: (rehearsal: Rehearsal) => Promise<void>): Promise<boolean>;
	status(): string[];
	stop(): void;
};

// If hands-free keeps coming back this fast, something else wants it, and the plugin gives up.
const FIGHT_MS = 10_000;
const MAX_REPAIRS = 5;

// AVAudioSessionRouteChangeReasonOldDeviceUnavailable
const DEVICE_GONE = 2;

export function createCallAudio({
	session,
	unit,
	callOptions,
	everyCall,
	headphonesMic,
	tell,
}: Parts): CallAudio {
	let calling = false;
	let rehearsing = false;
	let active = false;
	let confirmed = false;
	let headphones = false;
	let wantsMic = false;
	let asksForMic = false;
	let unsupported = false;
	let repairs = 0;
	let repairedAt = 0;
	let checks = 0;
	let turns = 0;
	let before: SessionConfig | undefined;

	const isMicOn = () => session.headphonesMic() === 'on';
	// With the AirPods mic on, iOS says hands-free in either quality.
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

	function restore() {
		if (before && session.isUnchanged()) session.write(before);
	}

	function start() {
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

	// Discord can close its audio while the session is still held, and then it stays set up for a call.
	async function tidyUp(turn: number) {
		await wait(SETTLE_MS);

		if (turn === turns) restore();
	}

	function takeOver() {
		let options = callOptions.get();

		// The first call shows which options Discord uses.
		if (options === undefined) {
			const current = session.read();

			if (current.category !== PLAY_AND_RECORD) return;

			({ options } = current);

			// Recordings can use other options than calls.
			if (!rehearsing) callOptions.set(options);
		}

		if (session.hold(fullQuality(options, asksForMic)) || !asksForMic) return;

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

		// After headphones reconnect, iOS stays with the iPhone's mic.
		if (asksForMic && hasHeadphones(session.outputs()) && session.headphonesMic() === 'offered') {
			session.chooseHeadphonesMic();
			await wait(SETTLE_MS);

			if (isOver()) return;
		}

		// From here on, the loudspeaker is the user's choice.
		if (confirmed) return;

		if (!isFullQuality()) {
			// Discord forces the loudspeaker when headphones are still switching.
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

		// Picking the loudspeaker doesn't disconnect the headphones.
		headphones = hasHeadphones(outputs) || (had && reason !== DEVICE_GONE);

		if (!active) {
			if (!had && headphones && !unsupported) say('REJOIN');
		} else if (had && !headphones) {
			session.release();
			say('DISCONNECTED');
		} else if (!had && headphones) {
			runCheck();
		} else if (outputs.includes(HANDS_FREE_PORT)) {
			// The AirPods mic looks like hands-free too.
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

			// The call goes on, so it gets hands-free back.
			if (wasActive) session.write(allowHandsFree(session.read()));
			else restore();
		},
	};
}
