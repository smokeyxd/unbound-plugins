// A simulated iPhone running Discord. It routes sound the way Apple documents AVAudioSession.
// Exports: createPhone, MODES, RECORDING_PATH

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
type Any = any;
type Implementation = (...args: Any[]) => boolean;

export type PhoneOptions = {
	headphones?: boolean;
	imports?: number;
	lockable?: boolean;
	refusesA2dp?: boolean;
	callOptions?: number;
	isOld?: boolean;
	// Waits: iOS uses the mic once it is chosen. Dropped: iOS doesn't even show that it was asked.
	airPodsMic?: 'works' | 'waits' | 'ignored' | 'dropped' | 'refused';
	recording?: Uint8Array;
	recordingFails?: 'to start' | 'to start in time' | 'to end' | 'to play';
	leavesSession?: boolean;
};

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
		busy: false,
		preferredMic: undefined as string | undefined,
		refusals: 0,
		setups: 0,
		micMode: 'standard',
		isRecording: false,
		krisp: undefined as boolean | undefined,
	};
	const observers = new Set<(notification: NativeObjectHandle) => void>();
	const heard: string[] = [];
	const files = new Map<string, Uint8Array>();
	const recorded: { unit: Unit; mic: string; krisp: boolean }[] = [];
	const played: { data: Uint8Array; output: string }[] = [];
	const playing = new Set<NativeObjectHandle>();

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

		// Both ports are called hands-free then, as measured on iOS 27.3 (github.com/getroundhouse/roundhouse).
		if (recordsWell()) return 'BluetoothHFP';

		// The voice unit turns on voiceChat mode by itself.
		const isChat = state.unit === 'vpio' || CHAT_MODES.includes(state.mode);

		// The speaker option wins, even over headphones.
		if (state.options & SPEAKER) return 'Speaker';

		// The chat modes allow hands-free by themselves, and iOS prefers it.
		if (state.headphones && (isChat || state.options & HANDS_FREE)) return 'BluetoothHFP';
		if (state.headphones && state.options & A2DP && !refusesA2dp) return 'BluetoothA2DPOutput';

		return 'Receiver';
	}

	const micName = () => (output() === 'BluetoothHFP' ? 'AirPods Pro' : 'iPhone Microphone');

	function notify(reason: number) {
		for (const observer of observers)
			observer(native.objc.create('NSNotification', { reason }));
	}

	function settle(reason: number) {
		const now = recordsWell() ? 'AirPods with their mic, in high quality' : output();

		if (now === heard.at(-1)) return;

		heard.push(now);

		if (!state.busy) notify(reason);
	}

	function apply(category: string, mode: string, options: Any): boolean {
		// iOS only allows hands-free in categories that record.
		if (Number(options) & HANDS_FREE && category !== PLAY_AND_RECORD) return false;
		if (Number(options) & WELL_RECORDED && (isOld || airPodsMic === 'refused')) return false;
		if (state.refusals-- > 0) return false;

		const dropped = airPodsMic === 'dropped' ? WELL_RECORDED : 0;

		Object.assign(state, { category, mode, options: Number(options) & ~dropped });
		state.setups++;
		settle(3);

		return true;
	}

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

	function createUnit() {
		const description = ffi.alloc(20);

		ffi.write(description, 'u32', FOUR_CC.vpio, 4);

		const found = symbols[memory.imported ?? LOOKUP]!(null, description);

		if (!found?.component) throw new Error('The call has no sound: no audio unit was found.');

		state.unit = found.component;
		settle(3);
	}

	// Unbound's loader frees this error when the method is hooked (marioparaschiv/unbound#2673).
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

	function tearDown() {
		state.unit = undefined;
		state.speakerForced = false;
		// iOS refuses this one, because it still allows hands-free.
		setUp(SET_UP, SOLO_AMBIENT, DEFAULT, HANDS_FREE);
		setUp(SET_UP, SOLO_AMBIENT, DEFAULT, 0);
	}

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
		configure(mode = VOICE_CHAT, options = callOptions) {
			setUp(SET_UP, PLAY_AND_RECORD, mode, options);
		},
		setMode(mode: string) {
			setUp(SET_MODE, mode);
		},
		forceSpeaker() {
			native.objc.bridge.invoke(session, 'overrideOutputAudioPort:error:', [0x73706b72, null]);
		},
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
		async reconnect() {
			await connectionState('DISCONNECTED');
			await connectionState('CONNECTING');
			createUnit();
			discord.configure();
			state.krisp = usesKrisp();
			await connectionState('RTC_CONNECTED');
		},
		async watchStream() {
			await connectionState('RTC_CONNECTED', 'stream');
		},
		// Discord can end the audio before or after JavaScript hears about it.
		async leave({ engineIsFirst = false } = {}) {
			state.channel = undefined;
			if (engineIsFirst) tearDown();
			flux.emit('RTCConnection');
			if (!engineIsFirst) tearDown();
		},
		play() {
			setUp(SET_UP, 'AVAudioSessionCategoryPlayback', DEFAULT, 0);
		},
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
		native: {
			ffi,
			objc: {
				block: (_signature: Any, implementation: Any) => implementation,
				data: (bytes: Any) => bytes,
			} as Any,
		},
		changeSession: (mode: string) => apply(PLAY_AND_RECORD, mode, callOptions),
		repeatRouteChange: () => notify(8),
		emitCallChange: () => flux.emit('RTCConnection'),
		reloadJavaScript: () => observers.clear(),
		connectHeadphones() {
			state.headphones = true;
			settle(1);
		},
		disconnectHeadphones() {
			state.headphones = false;
			settle(2);
		},
		isUntouched: () =>
			memory.imported === undefined &&
			memory.handler === originalHandler &&
			[...originals].every(([selector, original]) => methods.get(selector) === original),
		isWatched: () => observers.size > 0,
	};
}
