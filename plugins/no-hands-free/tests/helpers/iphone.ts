import { flux, native } from '@unbound-app/api/testing';
import type { NativeObjectHandle } from '@unbound-app/api/native';

const PLAY_AND_RECORD = 'AVAudioSessionCategoryPlayAndRecord';
const DEFAULT = 'AVAudioSessionModeDefault';
const VOICE_CHAT = 'AVAudioSessionModeVoiceChat';
const VIDEO_CHAT = 'AVAudioSessionModeVideoChat';
const CHAT_MODES = [VOICE_CHAT, VIDEO_CHAT, 'AVAudioSessionModeGameChat'];

const MIX = 0x1;
const HANDS_FREE = 0x4;
const SPEAKER = 0x8;
const A2DP = 0x20;

const LOOKUP = 'AudioComponentFindNext';
const FOUR_CC = { vpio: 0x7670696f, rioc: 0x72696f63 };

export const OPTIONS = { MIX, HANDS_FREE, SPEAKER, A2DP };
export const MODES = { DEFAULT, VOICE_CHAT, VIDEO_CHAT };

type Unit = keyof typeof FOUR_CC;
// UNKNOWN: native values are opaque to the plugin, and each fake below knows its own.
type Any = any;

export type PhoneOptions = {
	/** AirPods are connected. */
	headphones?: boolean;
	/** How many imports of `AudioComponentFindNext` Discord has. */
	imports?: number;
	/** iOS lets the loader make hooks. */
	hookable?: boolean;
	/** iOS refuses to play over A2DP, for a reason no documentation mentions. */
	refusesA2dp?: boolean;
};

/**
 * An iPhone running Discord. Where sound goes follows Apple's documentation of `AVAudioSession`, quoted where it
 * applies, and Discord starts a call's audio the way WebRTC does: look up the voice unit, then set up the session.
 */
export function createPhone({
	headphones = true,
	imports = 1,
	hookable = true,
	refusesA2dp = false,
}: PhoneOptions = {}) {
	const state = {
		headphones,
		category: 'AVAudioSessionCategorySoloAmbient',
		mode: DEFAULT,
		options: 0,
		speakerForced: false,
		unit: undefined as Unit | undefined,
		channel: undefined as string | undefined,
		/** JavaScript is stuck, so notifications time out like hooks do. */
		busy: false,
	};
	const strings = new Map<NativeObjectHandle, string>();
	const observers = new Set<(notification: NativeObjectHandle) => void>();
	let lastOutput = '';

	function output(): string {
		if (state.category !== PLAY_AND_RECORD)
			return state.headphones ? 'BluetoothA2DPOutput' : 'Speaker';

		if (state.speakerForced) return 'Speaker';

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

	function text(value: Any): string {
		const found = typeof value === 'string' ? value : strings.get(value);

		if (found === undefined) throw new Error('AVAudioSession crashed: a string argument was nil.');

		return found;
	}

	/** "A notification the system posts when its audio route changes." */
	function settle(reason: number) {
		const now = output();

		if (now === lastOutput) return;

		lastOutput = now;

		if (state.busy) return;

		for (const observer of observers)
			observer(native.objc.create('NSNotification', { reason }));
	}

	function apply(config: { category?: Any; mode?: Any; options?: number }) {
		if (config.category !== undefined) state.category = text(config.category);
		if (config.mode !== undefined) state.mode = text(config.mode);
		if (config.options !== undefined) state.options = Number(config.options);

		settle(3);

		return true;
	}

	native.objc.registerClass('NSString', {
		methods: { 'initWithString:': (self, value) => (strings.set(self, String(value)), self) },
	});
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
	native.objc.registerClass('AVAudioSessionRouteDescription', {
		methods: {
			'valueForKeyPath:': (_self, path) =>
				path === 'outputs.portType'
					? [output()]
					: [output() === 'BluetoothHFP' ? 'BluetoothHFP' : 'MicrophoneBuiltIn'],
		},
	});
	native.objc.registerClass('AVAudioSession', {
		classMethods: { sharedInstance: () => session },
		methods: {
			category: () => state.category,
			mode: () => state.mode,
			categoryOptions: () => state.options,
			currentRoute: () => native.objc.create('AVAudioSessionRouteDescription'),
			'setCategory:withOptions:error:': (_self, category, options: Any) =>
				apply({ category, options }),
			'setCategory:mode:options:error:': (_self, category, mode, options: Any) =>
				apply({ category, mode, options }),
			'setCategory:mode:routeSharingPolicy:options:error:': (
				_self,
				category,
				mode,
				_policy,
				options: Any,
			) => apply({ category, mode, options }),
			'setMode:error:': (_self, mode) => apply({ mode }),
			'overrideOutputAudioPort:error:': (_self, port) => {
				state.speakerForced = Number(port) !== 0;
				settle(4);

				return true;
			},
		},
	});

	const session = native.objc.create('AVAudioSession');
	const originalHandler = { name: 'default_unexpected_handler' };
	const memory = { handler: originalHandler as Any, imported: undefined as string | undefined };
	const symbols: Record<string, (...args: Any[]) => Any> = {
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
	}

	function connectionState(value: string, context = 'default') {
		const action = { type: 'RTC_CONNECTION_STATE', state: value, context };

		return flux.dispatch(action);
	}

	const discord = {
		/** Sets the session up on WebRTC's thread, where the hooks see it. */
		configure(mode = VOICE_CHAT, options = MIX | HANDS_FREE) {
			native.objc.bridge.invoke(session, 'setCategory:mode:options:error:', [
				PLAY_AND_RECORD,
				mode,
				options,
				null,
			]);
		},
		/** The same while JavaScript is too busy to answer the hooks in time, and maybe to notice the new route. */
		configureUnseen({ noticed = false } = {}) {
			state.busy = !noticed;
			apply({ category: PLAY_AND_RECORD, mode: VOICE_CHAT, options: MIX | HANDS_FREE });
			state.busy = false;
		},
		/** `AudioSessionModeManager`, when someone turns a camera on or off. */
		setMode(mode: string) {
			native.objc.bridge.invoke(session, 'setMode:error:', [mode, null]);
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
			if (storeIsLate) flux.emit('RTCConnection');
			await connectionState('RTC_CONNECTED');
		},
		/** The network drops for a moment. The connection survives, its audio starts anew. */
		async reconnect() {
			await connectionState('DISCONNECTED');
			await connectionState('CONNECTING');
			createUnit();
			discord.configure();
			await connectionState('RTC_CONNECTED');
		},
		/** A stream someone shares in the call has a connection of its own. */
		async watchStream() {
			await connectionState('RTC_CONNECTED', 'stream');
		},
		async leave() {
			state.channel = undefined;
			flux.emit('RTCConnection');
			state.unit = undefined;
			state.speakerForced = false;
			apply({ category: 'AVAudioSessionCategorySoloAmbient', mode: DEFAULT, options: 0 });
		},
		/** Voice messages go through the media engine too, without a voice connection. */
		recordVoiceMessage() {
			createUnit();
			discord.configure();
		},
	};

	flux.seed({ RTCConnection: { getChannelId: () => state.channel } });
	lastOutput = output();

	return {
		state,
		output,
		discord,
		/** What a plugin gets as `context.native`. */
		native: {
			ffi,
			objc: {
				block: (_signature: Any, implementation: Any) => implementation,
				...(!hookable && {
					hook: () => {
						throw new Error('Native hook closure is unavailable on this device');
					},
				}),
			} as Any,
		},
		connectHeadphones() {
			state.headphones = true;
			settle(1);
		},
		disconnectHeadphones() {
			state.headphones = false;
			settle(2);
		},
		/** Discord's import and the C++ handler are as iOS had them. */
		isImportUntouched: () =>
			memory.imported === undefined && memory.handler === originalHandler,
		isWatched: () => observers.size > 0,
	};
}
