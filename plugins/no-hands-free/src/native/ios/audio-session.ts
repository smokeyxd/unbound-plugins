import type { NativeBridge, NativeObjectHandle } from '@unbound-app/api/native';

import { isSameConfig, type SessionConfig } from '~/lib/session';
import { createSetupLock } from '~/native/ios/setup-lock';

// AVCaptureMicrophoneMode
const MIC_MODES = ['Standard', 'Wide Spectrum', 'Voice Isolation'];

/** Whether the headphones' mic records in high quality, could if it was chosen, or can't. */
export type HeadphonesMic = 'on' | 'offered' | 'not offered';

/** Discord's `AVAudioSession`. */
export type AudioSession = {
	read(): SessionConfig;
	/** Sets the session up. Returns whether iOS accepted it. */
	write(config: SessionConfig): boolean;
	/**
	 * Sets the session up and keeps it that way until `release`, whatever Discord asks for. Returns whether iOS accepted
	 * it; a setup it refused isn't held.
	 */
	hold(config: SessionConfig): boolean;
	/** Lets Discord set the session up again. */
	release(): void;
	/** Whether Discord's setups are being ignored. */
	isHeld(): boolean;
	/** Whether the session is still set up the way the plugin did last. */
	isUnchanged(): boolean;
	/** The port types sound comes out of, such as `BluetoothA2DPOutput`. */
	outputs(): string[];
	/** The port types sound is recorded from, such as `MicrophoneBuiltIn`. */
	inputs(): string[];
	/** What iOS calls the mic in use, such as `iPhone Microphone`. */
	micName(): string;
	/** Whether this iOS can be asked for the headphones' mic in high quality. */
	canAskForMic(): boolean;
	/** The state of the headphones' mic, once the session asked for it. */
	headphonesMic(): HeadphonesMic;
	/** Makes iOS record from the headphones' mic it offers, until `forgetMic`. */
	chooseHeadphonesMic(): void;
	/** Lets iOS pick the mic again. */
	forgetMic(): void;
	/** How sound is recorded, to find out why a mic sounds wrong. */
	recording(): string;
	/** The mic mode picked in Control Center for Discord, and the one iOS applies. */
	micMode(): string;
	/** Undoes a forced loudspeaker. */
	releaseSpeaker(): void;
	/** Calls `listener` with iOS's reason after each route change. Returns a remover. */
	onRouteChange(listener: (reason: number) => void): () => void;
};

/**
 * @description Opens Discord's `AVAudioSession`.
 * @param native The plugin's native bridge.
 * @returns What the plugin reads and changes on it.
 */
export function openAudioSession(native: NativeBridge): AudioSession {
	const { objc } = native;
	const setups = createSetupLock(native);
	const session = objc.call(
		objc.getClass('AVAudioSession')!,
		'sharedInstance',
	) as NativeObjectHandle;
	let held = false;
	let isMicChosen = false;
	/** What the plugin asked for last, and what iOS made of it: it may leave out what it ignores. */
	let asked: SessionConfig | undefined;
	let made: SessionConfig | undefined;

	const get = (property: string) => objc.invoke(session, property, []);

	function describePorts(path: `${'inputs' | 'outputs'}.${'portType' | 'portName'}`): string[] {
		const route = get('currentRoute') as NativeObjectHandle | null;

		return route ? (objc.invoke(route, 'valueForKeyPath:', [path]) as string[]) : [];
	}

	/** Asks a port about high quality recording over Bluetooth, which iOS 26 added. */
	function recordsWell(port: NativeObjectHandle, state: 'isSupported' | 'isEnabled'): boolean {
		if (!objc.respondsTo(port, 'bluetoothMicrophoneExtension')) return false;

		const mic = objc.invoke(port, 'bluetoothMicrophoneExtension', []);

		if (!mic) return false;

		const recording = objc.invoke(mic as NativeObjectHandle, 'highQualityRecording', []);

		return objc.invoke(recording as NativeObjectHandle, state, []) === true;
	}

	function offeredMic(): NativeObjectHandle | undefined {
		const mics = (get('availableInputs') ?? []) as NativeObjectHandle[];

		return mics.find((port) => recordsWell(port, 'isSupported'));
	}

	function prefer(port: NativeObjectHandle | null) {
		objc.invoke(session, 'setPreferredInput:error:', [port, null]);
		isMicChosen = port !== null;
	}

	function read(): SessionConfig {
		return {
			category: String(get('category')),
			mode: String(get('mode')),
			options: Number(get('categoryOptions')),
		};
	}

	const isUnchanged = () => made !== undefined && isSameConfig(read(), made);

	function write(config: SessionConfig): boolean {
		const { category, mode, options } = config;
		const isDone =
			isSameConfig(read(), config) ||
			(asked !== undefined && isSameConfig(asked, config) && isUnchanged());
		const isAccepted =
			isDone ||
			objc.invoke(session, 'setCategory:mode:options:error:', [
				category,
				mode,
				options,
				null,
			]) === true;

		if (isAccepted) {
			asked = config;
			made = read();
		} else logger.warn(`iOS refused ${category}, ${mode}, options ${options}.`);

		return isAccepted;
	}

	function release() {
		setups.unlock();
		held = false;
	}

	return {
		read,
		write,

		hold(config) {
			release();

			// Holding a setup iOS refused would keep Discord's own out too, and leave the call without sound or mic.
			if (!write(config)) return false;

			// Asking for the mode it already has proves the lock answers, and changes nothing if it doesn't.
			held = setups.lock() && objc.invoke(session, 'setMode:error:', [config.mode, null]) === true;

			if (!held) release();

			return true;
		},

		release,
		isHeld: () => held,
		isUnchanged,
		outputs: () => describePorts('outputs.portType'),
		inputs: () => describePorts('inputs.portType'),
		micName: () => describePorts('inputs.portName').join(', '),
		canAskForMic: () => objc.getClass('AVAudioSessionPortExtensionBluetoothMicrophone') !== null,

		headphonesMic() {
			const route = get('currentRoute') as NativeObjectHandle | null;
			const used = (route ? objc.invoke(route, 'inputs', []) : []) as NativeObjectHandle[];

			if (used.some((port) => recordsWell(port, 'isEnabled'))) return 'on';

			return offeredMic() ? 'offered' : 'not offered';
		},

		chooseHeadphonesMic() {
			const mic = offeredMic();

			if (mic) prefer(mic);
		},

		forgetMic() {
			if (isMicChosen) prefer(null);
		},

		recording() {
			const source = get('inputDataSource') as NativeObjectHandle | null;
			const name = source ? objc.invoke(source, 'dataSourceName', []) : 'default';
			const milliseconds = (property: string) => (Number(get(property)) * 1000).toFixed(1);

			return [
				`${name} mic`,
				`${get('sampleRate')} Hz (asked ${get('preferredSampleRate')})`,
				`${milliseconds('IOBufferDuration')} ms (asked ${milliseconds('preferredIOBufferDuration')})`,
				`gain ${Number(get('inputGain')).toFixed(2)}`,
			].join(', ');
		},

		micMode() {
			const camera = objc.getClass('AVCaptureDevice');

			if (!camera) return 'unknown';

			const name = (property: string) => {
				const mode = Number(objc.call(camera, property));

				return MIC_MODES[mode] ?? `mode ${mode}`;
			};

			return `${name('preferredMicrophoneMode')} picked, ${name('activeMicrophoneMode')} applied`;
		},

		releaseSpeaker() {
			objc.invoke(session, 'overrideOutputAudioPort:error:', [0, null]);
		},

		onRouteChange(listener) {
			const center = objc.call(
				objc.getClass('NSNotificationCenter')!,
				'defaultCenter',
			) as NativeObjectHandle;
			// Its own queue, since the caller waits for JavaScript and the main thread must not.
			const queue = objc.create('NSOperationQueue', 'init', []);
			const block = objc.block({ returnType: 'void', args: ['object'] }, ((
				notification: NativeObjectHandle,
			) => {
				const info = objc.invoke(notification, 'userInfo', []) as Record<
					string,
					unknown
				> | null;

				listener(Number(info?.AVAudioSessionRouteChangeReasonKey));
			}) as never);
			const observer = objc.invoke(center, 'addObserverForName:object:queue:usingBlock:', [
				'AVAudioSessionRouteChangeNotification',
				null,
				queue,
				block,
			]) as NativeObjectHandle;

			return () => {
				objc.invoke(center, 'removeObserver:', [observer]);
			};
		},
	};
}
