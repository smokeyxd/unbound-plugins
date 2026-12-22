import type { NativeObjectHandle } from '@unbound-app/api/native';
import { flux, native } from '@unbound-app/api/testing';

const PLAY_AND_RECORD = 'AVAudioSessionCategoryPlayAndRecord';
const SOLO_AMBIENT = 'AVAudioSessionCategorySoloAmbient';
const DEFAULT = 'AVAudioSessionModeDefault';
const VOICE_CHAT = 'AVAudioSessionModeVoiceChat';
const VIDEO_CHAT = 'AVAudioSessionModeVideoChat';
const CHAT_MODES = [VOICE_CHAT, VIDEO_CHAT, 'AVAudioSessionModeGameChat'];

const MIX = 0x1;
const HANDS_FREE = 0x4;
const SPEAKER = 0x8;
const A2DP = 0x20;
const WELL_RECORDED = 0x80000;

const LOOKUP = 'AudioComponentFindNext';
const FOUR_CC = { vpio: 0x7670696f, rioc: 0x72696f63 };

const SET_UP = 'setCategory:mode:options:error:';
const SET_MODE = 'setMode:error:';

export const OPTIONS = { MIX, HANDS_FREE, SPEAKER, A2DP, WELL_RECORDED };
export const MODES = { DEFAULT, VOICE_CHAT, VIDEO_CHAT };
export const RECORDING_PATH = '/private/var/mobile/Containers/Data/tmp/my recording.ogg';

type Unit = keyof typeof FOUR_CC;
// UNKNOWN: native values are opaque to the plugin, and each fake below knows its own.
type Any = any;
type Implementation = (...args: Any[]) => boolean;

export type PhoneOptions = {
	/** AirPods are connected. */
	headphones?: boolean;
	/** How many imports of `AudioComponentFindNext` Discord has. */
	imports?: number;
	/** The Objective-C runtime can be reached, so methods can be swapped. */
	lockable?: boolean;
	/** iOS refuses to play over A2DP, for a reason no documentation mentions. */
	refusesA2dp?: boolean;
	/** What Discord allows in calls. */
	callOptions?: number;
	/** An iOS from before 26, which knows nothing of recording well over Bluetooth. */
	isOld?: boolean;
	/**
	 * What comes of asking for the AirPods' mic in high quality. iOS ignores it for other headphones and in the EU, and
	 * may not even report that it was asked ("dropped"). "Refused" is what the documentation rules out. "Waits" is iOS
	 * leaving the mic with the iPhone until it is chosen.
	 */
	airPodsMic?: 'works' | 'waits' | 'ignored' | 'dropped' | 'refused';
	/** The recording Discord hands over, or none. */
	recording?: Uint8Array;
	/** Why a recording fails, if it does. */
	recordingFails?: 'to start' | 'to start in time' | 'to end' | 'to play';
	/** Discord leaves the session the way it was for a recording. */
	leavesSession?: boolean;
};

/**
 * An iPhone running Discord. Where sound goes follows Apple's documentation of `AVAudioSession`, quoted where it
 * applies, and Discord starts a call's audio the way WebRTC does: look up the voice unit, then set up the session.
 */
export function createPhone({
	headphones = true,
	imports = 1,
	lockable = true,
	refusesA2dp = false,
	callOptions = MIX | HANDS_FREE,
	isOld = false,
	airPodsMic = 'ignored',
	recording = new Uint8Array(),
	recordingFails,
	leavesSession = false,
}: PhoneOptions = {}) {
	const state = {
		headphones,
		category: SOLO_AMBIENT,
		mode: DEFAULT,
		options: 0,
		speakerForced: false,
		unit: undefined as Unit | undefined,
		channel: undefined as string | undefined,
		/** JavaScript is stuck, so notifications are missed. */
		busy: false,
		/** The mic an app asked for. */
		preferredMic: undefined as string | undefined,
		/** How many setups iOS refuses from now on. */
		refusals: 0,
		/** How many it took. Each one can be heard as a gap. */
		setups: 0,
		/** The mic mode picked in Control Center, by Discord's name. */
		micMode: 'standard',
		/** Discord records outside a call. */
		isRecording: false,
		/** Whether Discord filters the call with Krisp. */
		krisp: undefined as boolean | undefined,
	};
	const observers = new Set<(notification: NativeObjectHandle) => void>();
	/** Everything sound came out of, in order. Even a moment in hands-free can be heard. */
	const heard: string[] = [];
	const files = new Map<string, Uint8Array>();
	/** What Discord recorded outside calls, and with what. */
	const recorded: { unit: Unit; mic: string; krisp: boolean }[] = [];
	/** What an audio player played, and through what. */
	const played: { data: Uint8Array; output: string }[] = [];
	/** The audio players that play now. */
	const playing = new Set<NativeObjectHandle>();

	/**
	 * iOS 26: "full-bandwidth audio in both input & output directions, if the Bluetooth route supports it". "It is currently
	 * compatible only with mode AVAudioSessionModeDefault." On real AirPods it starts once something records.
	 */
	function recordsWell(): boolean {
		const isAsked = Boolean(state.options & WELL_RECORDED) && state.category === PLAY_AND_RECORD;
		const isChosen = airPodsMic === 'works' || state.preferredMic === 'AirPods Pro';

		return (
			isAsked &&
			isChosen &&
			offersMic() &&
			!state.speakerForced &&
			state.mode === DEFAULT &&
			state.unit === 'rioc'
		);
	}

	const offersMic = () =>
		state.headphones && !isOld && (airPodsMic === 'works' || airPodsMic === 'waits');

	function output(): string {
		if (state.category !== PLAY_AND_RECORD)
			return state.headphones ? 'BluetoothA2DPOutput' : 'Speaker';

		if (state.speakerForced) return 'Speaker';

		// Measured on iOS 27.3: with the AirPods' mic on, both ports are called hands-free, in high quality too.
		// https://github.com/getroundhouse/roundhouse/blob/main/docs/reference/bluetooth-audio.md
		if (recordsWell()) return 'BluetoothHFP';

		// "When an app uses this Audio Unit without explicitly setting its mode to a chat variant, the session sets the
		// voiceChat mode implicitly."
		const isChat = state.unit === 'vpio' || CHAT_MODES.includes(state.mode);

		// The speaker option wins "even when other accessories, such as headphones and wireless Bluetooth headphones, are
		// in use".
		if (state.options & SPEAKER) return 'Speaker';

		// "Setting this mode also causes the system to automatically apply the allowBluetoothHFP category option", and
		// "the system gives hands-free ports a higher priority for routing".
		if (state.headphones && (isChat || state.options & HANDS_FREE)) return 'BluetoothHFP';
		if (state.headphones && state.options & A2DP && !refusesA2dp) return 'BluetoothA2DPOutput';

		return 'Receiver';
	}

	const micName = () => (output() === 'BluetoothHFP' ? 'AirPods Pro' : 'iPhone Microphone');

	function notify(reason: number) {
		for (const observer of observers)
			observer(native.objc.create('NSNotification', { reason }));
	}

	/** "A notification the system posts when its audio route changes." */
	function settle(reason: number) {
		const now = recordsWell() ? 'AirPods with their mic, in high quality' : output();

		if (now === heard.at(-1)) return;

		heard.push(now);

		if (!state.busy) notify(reason);
	}

	function apply(category: string, mode: string, options: Any): boolean {
		// Hands-free can only be allowed "if the audio session category is playAndRecord or record".
		if (Number(options) & HANDS_FREE && category !== PLAY_AND_RECORD) return false;
		if (Number(options) & WELL_RECORDED && (isOld || airPodsMic === 'refused')) return false;
		if (state.refusals-- > 0) return false;

		const dropped = airPodsMic === 'dropped' ? WELL_RECORDED : 0;

		Object.assign(state, { category, mode, options: Number(options) & ~dropped });
		state.setups++;
		settle(3);

		return true;
	}

	/** The methods of `AVAudioSession` that set it up, as the Objective-C runtime holds them. */
	const methods = new Map<string, Implementation>([
		['setCategory:error:', (category) => apply(category, state.mode, 0)],
		['setCategory:withOptions:error:', (category, options) => apply(category, state.mode, options)],
		[SET_UP, apply],
		[
			'setCategory:mode:routeSharingPolicy:options:error:',
			(category, mode, _policy, options) => apply(category, mode, options),
		],
		[SET_MODE, (mode) => apply(state.category, mode, state.options)],
	]);
	const originals = new Map(methods);
	const answerYes: Implementation = () => true;

	native.objc.registerClass('NSOperationQueue');
	native.objc.registerClass('NSNotification', {
		methods: {
			userInfo: (self) => ({
				AVAudioSessionRouteChangeReasonKey: Number(
					native.objc.bridge.getIvar(self, 'reason'),
				),
			}),
		},
	});
	native.objc.registerClass('NSNotificationCenter', {
		classMethods: { defaultCenter: () => native.objc.create('NSNotificationCenter') },
		methods: {
			'addObserverForName:object:queue:usingBlock:': (_self, _name, _object, _queue, block: Any) => {
				observers.add(block);

				return block;
			},
			'removeObserver:': (_self, block: Any) => void observers.delete(block),
		},
	});
	if (!isOld) {
		native.objc.registerClass('AVAudioSessionCapability', {
			methods: {
				isSupported: () => offersMic(),
				isEnabled: () => recordsWell(),
			},
		});
		native.objc.registerClass('AVAudioSessionPortExtensionBluetoothMicrophone', {
			methods: { highQualityRecording: () => native.objc.create('AVAudioSessionCapability') },
		});
	}

	native.objc.registerClass('AVAudioSessionPortDescription', {
		methods: {
			...(!isOld && {
				/** "Nil for all ports for which this capability set doesn't apply." */
				bluetoothMicrophoneExtension: (self) =>
					native.objc.bridge.getIvar(self, 'name') === 'AirPods Pro'
						? native.objc.create('AVAudioSessionPortExtensionBluetoothMicrophone')
						: null,
			}),
		},
	});
	const port = (name: string) => native.objc.create('AVAudioSessionPortDescription', { name });

	native.objc.registerClass('AVAudioSessionRouteDescription', {
		methods: {
			inputs: () => [port(micName())] as Any,
			'valueForKeyPath:': (_self, path) =>
				({
					'outputs.portType': [output()],
					'inputs.portType': [
						output() === 'BluetoothHFP' ? 'BluetoothHFP' : 'MicrophoneBuiltIn',
					],
					'inputs.portName': [micName()],
				})[String(path)]!,
		},
	});
	native.objc.registerClass('AVCaptureDevice', {
		classMethods: {
			preferredMicrophoneMode: () => (state.micMode === 'voice_isolation' ? 2 : 0),
			activeMicrophoneMode: () => 0,
		},
	});
	native.objc.registerClass('NSData', {
		classMethods: {
			'dataWithContentsOfFile:': (_self, path) => (files.get(String(path)) ?? null) as Any,
		},
	});
	native.objc.registerClass('NSFileManager', {
		classMethods: { defaultManager: () => native.objc.create('NSFileManager') },
		methods: { 'removeItemAtPath:error:': (_self, path) => files.delete(String(path)) },
	});
	native.objc.registerClass('AVAudioPlayer', {
		methods: {
			'initWithData:error:'(self, data: Any) {
				if (recordingFails === 'to play') throw new Error('objc.create returned nil');

				native.objc.bridge.setIvar(self, 'data', data);

				return self;
			},
			play(self) {
				const data = native.objc.bridge.getIvar(self, 'data') as Any;

				played.push({ data, output: output() });
				playing.add(self);

				return true;
			},
			duration: () => 0.02,
			stop: (self) => void playing.delete(self),
		},
	});
	native.objc.registerClass('AVAudioSessionDataSourceDescription', {
		methods: { dataSourceName: () => 'Bottom' },
	});
	native.objc.registerClass('AVAudioSession', {
		classMethods: { sharedInstance: () => session },
		methods: {
			category: () => state.category,
			mode: () => state.mode,
			categoryOptions: () => state.options,
			currentRoute: () => native.objc.create('AVAudioSessionRouteDescription'),
			sampleRate: () => (output() === 'BluetoothHFP' ? 16000 : 48000),
			preferredSampleRate: () => 48000,
			IOBufferDuration: () => 0.0213,
			preferredIOBufferDuration: () => 0.02,
			inputGain: () => 0.5,
			inputDataSource: () => native.objc.create('AVAudioSessionDataSourceDescription'),
			availableInputs: () => {
				const isListed = state.options & HANDS_FREE || (state.options & WELL_RECORDED && offersMic());

				return ['iPhone Microphone', ...(state.headphones && isListed ? ['AirPods Pro'] : [])].map(
					port,
				) as Any;
			},
			'setPreferredInput:error:': (_self, mic: Any) => {
				state.preferredMic = mic
					? String(native.objc.bridge.getIvar(mic, 'name'))
					: undefined;
				settle(4);

				return true;
			},
			'overrideOutputAudioPort:error:': (_self, port) => {
				state.speakerForced = Number(port) !== 0;
				settle(4);

				return true;
			},
			...Object.fromEntries(
				[...methods.keys()].map((selector) => [
					selector,
					(_self: NativeObjectHandle, ...args: Any[]) => methods.get(selector)!(...args),
				]),
			),
		},
	});

	const session = native.objc.create('AVAudioSession');
	const originalHandler = { name: 'default_unexpected_handler' };
	const memory = { handler: originalHandler as Any, imported: undefined as string | undefined };
	const runtime: Record<string, (...args: Any[]) => Any> = {
		objc_getClass: (name) => name,
		class_getClassMethod: (name, selector) =>
			name === 'NSNull' && selector === 'supportsSecureCoding' ? { answersYes: true } : null,
		class_getInstanceMethod: (name, selector) =>
			name === 'AVAudioSession' && methods.has(selector) ? { selector } : null,
		class_addMethod(name, selector, implementation) {
			if (name !== 'AVAudioSession' || methods.has(selector)) return false;

			methods.set(selector, implementation);

			return true;
		},
		method_getImplementation: (method) =>
			method.answersYes ? answerYes : methods.get(method.selector),
		method_getTypeEncoding: () => 'B48@0:8@16@24Q32^@40',
		method_setImplementation(method, implementation) {
			const previous = methods.get(method.selector);

			methods.set(method.selector, implementation);

			return previous;
		},
	};
	const symbols: Record<string, (...args: Any[]) => Any> = {
		...(lockable && runtime),
		[LOOKUP]: (_previous, description) => {
			const subtype = description.view.getUint32(4, true);

			return Object.entries(FOUR_CC).find(([, code]) => code === subtype)
				? { component: subtype === FOUR_CC.rioc ? 'rioc' : 'vpio' }
				: null;
		},
		_ZSt14get_unexpectedv: () => memory.handler,
		_ZSt14set_unexpectedPFvvE: (next) => {
			const previous = memory.handler;

			memory.handler = next;

			return previous;
		},
	};
	const ffi: Any = {
		symbol: (name: string) => (name in symbols ? { symbol: name } : null),
		call: (pointer: Any, _signature: Any, ...args: Any[]) => symbols[pointer.symbol]!(...args),
		alloc: (size: number) => ({ view: new DataView(new ArrayBuffer(size)) }),
		free: () => true,
		write: (pointer: Any, _type: string, value: number, offset = 0) =>
			pointer.view.setUint32(offset, value, true),
		rebind(name: string, replacement: Any) {
			if (name !== LOOKUP || !imports) return { original: { symbol: name }, slots: 0 };

			memory.imported = replacement.symbol;

			return { original: { symbol: name }, slots: imports };
		},
		restore() {
			memory.imported = undefined;

			return true;
		},
	};

	/** WebRTC's `VoiceProcessingAudioUnit::Init`, through Discord's own import. */
	function createUnit() {
		const description = ffi.alloc(20);

		ffi.write(description, 'u32', FOUR_CC.vpio, 4);

		const found = symbols[memory.imported ?? LOOKUP]!(null, description);

		if (!found?.component) throw new Error('The call has no sound: no audio unit was found.');

		state.unit = found.component;
		settle(3);
	}

	/**
	 * Discord's engine sets the session up. When iOS refuses, it hands back an error, and the engine keeps that. Unbound's
	 * loader frees the error first if the method is hooked with `objc.hook`: https://github.com/marioparaschiv/unbound/issues/2673
	 */
	function setUp(selector: string, ...args: Any[]) {
		const isAccepted = native.objc.bridge.invoke(session, selector, [...args, null]);
		const isHooked = native.calls.some(
			({ method, name }) => method === 'hook' && name === selector,
		);

		if (!isAccepted && isHooked) throw new Error('SIGSEGV in objc_retain: the error was freed.');
	}

	function connectionState(value: string, context = 'default') {
		const action = { type: 'RTC_CONNECTION_STATE', state: value, context };

		return flux.dispatch(action);
	}

	/** Ends the audio of a call. iOS refuses the first step, since it still allows hands-free. */
	function tearDown() {
		state.unit = undefined;
		state.speakerForced = false;
		setUp(SET_UP, SOLO_AMBIENT, DEFAULT, HANDS_FREE);
		setUp(SET_UP, SOLO_AMBIENT, DEFAULT, 0);
	}

	/** `getEffectiveNoiseCancellation`: Discord leaves noise to iOS's mic modes. It asks its own store, patches included. */
	const usesKrisp = () => {
		const { getSystemMicrophoneMode } = unbound.flux.getStore('MediaEngine');

		return !['voice_isolation', 'wide_spectrum'].includes(String(getSystemMicrophoneMode()));
	};

	const mediaEngine = {
		async startLocalAudioRecording({ noiseCancellation }: { noiseCancellation: boolean }) {
			if (recordingFails === 'to start') throw new Error('Failed to start local audio recording.');
			if (recordingFails === 'to start in time') await Bun.sleep(80);

			state.isRecording = true;
			createUnit();
			discord.configure();
			recorded.push({ unit: state.unit!, mic: micName(), krisp: noiseCancellation });
		},
		stopLocalAudioRecording(callback: (file: string, ms: number) => void) {
			state.isRecording = false;
			recorded.at(-1)!.mic = micName();
			if (!state.channel && !leavesSession) tearDown();
			if (recordingFails === 'to end') return;

			files.set(RECORDING_PATH, recording);
			callback(`file://${encodeURI(RECORDING_PATH)}`, 1000);
		},
	};
	const MediaEngine = {
		getMediaEngine: () => mediaEngine,
		getEchoCancellation: () => true,
		getNoiseSuppression: () => false,
		getAutomaticGainControl: () => true,
		getNoiseCancellation: () => true,
		getSystemMicrophoneMode: () => state.micMode,
	};

	const discord = {
		/** Sets the session up on the engine's own thread. */
		configure(mode = VOICE_CHAT, options = callOptions) {
			setUp(SET_UP, PLAY_AND_RECORD, mode, options);
		},
		/** `AudioSessionModeManager`, when someone turns a camera on or off. */
		setMode(mode: string) {
			setUp(SET_MODE, mode);
		},
		forceSpeaker() {
			native.objc.bridge.invoke(session, 'overrideOutputAudioPort:error:', [0x73706b72, null]);
		},
		/** `RTCConnection`: the socket connects, and once it is ready the media engine starts its audio. */
		async join({
			configure = () => discord.configure(),
			channelId = '1',
			storeIsLate = false,
		}: { configure?: () => void; channelId?: string; storeIsLate?: boolean } = {}) {
			state.channel = channelId;
			if (!storeIsLate) flux.emit('RTCConnection');
			await connectionState('CONNECTING');
			await connectionState('AUTHENTICATING');
			await connectionState('RTC_CONNECTING');
			createUnit();
			configure();
			state.krisp = usesKrisp();
			if (storeIsLate) flux.emit('RTCConnection');
			await connectionState('RTC_CONNECTED');
		},
		/** The network drops for a moment. The connection survives, its audio starts anew. */
		async reconnect() {
			await connectionState('DISCONNECTED');
			await connectionState('CONNECTING');
			createUnit();
			discord.configure();
			state.krisp = usesKrisp();
			await connectionState('RTC_CONNECTED');
		},
		/** A stream someone shares in the call has a connection of its own. */
		async watchStream() {
			await connectionState('RTC_CONNECTED', 'stream');
		},
		/** The engine ends its audio on its own thread, before or after JavaScript hears that the call is over. */
		async leave({ engineIsFirst = false } = {}) {
			state.channel = undefined;
			if (engineIsFirst) tearDown();
			flux.emit('RTCConnection');
			if (!engineIsFirst) tearDown();
		},
		/** A video in the chat. */
		play() {
			setUp(SET_UP, 'AVAudioSessionCategoryPlayback', DEFAULT, 0);
		},
		/** Voice messages go through the media engine too, without a voice connection. */
		recordVoiceMessage() {
			createUnit();
			discord.configure();
		},
	};

	flux.seed({ RTCConnection: { getChannelId: () => state.channel }, MediaEngine });
	heard.push(output());

	return {
		state,
		output,
		heard,
		recorded,
		played,
		playing,
		files,
		recordsWell,
		discord,
		/** What a plugin gets as `context.native`. */
		native: {
			ffi,
			objc: {
				block: (_signature: Any, implementation: Any) => implementation,
				data: (bytes: Any) => bytes,
			} as Any,
		},
		/** iOS changes the session itself, as it may for a call it shows as a phone call. */
		changeSession: (mode: string) => apply(PLAY_AND_RECORD, mode, callOptions),
		/** iOS reports the route it already has, as it does while headphones switch. */
		repeatRouteChange: () => notify(8),
		/** JavaScript hears of the call's state, without anything happening to the audio. */
		emitCallChange: () => flux.emit('RTCConnection'),
		/** Discord's JavaScript starts anew. What the old one listened to doesn't reach anything any more. */
		reloadJavaScript: () => observers.clear(),
		connectHeadphones() {
			state.headphones = true;
			settle(1);
		},
		disconnectHeadphones() {
			state.headphones = false;
			settle(2);
		},
		/** Discord's import, the C++ handler and the session's methods are as iOS had them. */
		isUntouched: () =>
			memory.imported === undefined &&
			memory.handler === originalHandler &&
			[...originals].every(([selector, original]) => methods.get(selector) === original),
		isWatched: () => observers.size > 0,
	};
}
