// Reads and changes Discord's audio session.
// Exports: openAudioSession

import type { NativeBridge, NativeObjectHandle } from '@unbound-app/api/native';

import { isSameConfig, type SessionConfig } from '~/lib/session';
import { createSetupLock } from '~/native/ios/setup-lock';

// AVCaptureMicrophoneMode
const MIC_MODES = ['Standard', 'Wide Spectrum', 'Voice Isolation'];

export type HeadphonesMic = 'on' | 'offered' | 'not offered';

export type AudioSession = {
	read(): SessionConfig;
	write(config: SessionConfig): boolean;
	hold(config: SessionConfig): boolean;
	release(): void;
	isHeld(): boolean;
	isUnchanged(): boolean;
	outputs(): string[];
	inputs(): string[];
	micName(): string;
	canAskForMic(): boolean;
	headphonesMic(): HeadphonesMic;
	chooseHeadphonesMic(): void;
	forgetMic(): void;
	recording(): string;
	micMode(): string;
	releaseSpeaker(): void;
	onRouteChange(listener: (reason: number) => void): () => void;
};

export function openAudioSession(native: NativeBridge): AudioSession {
	const { objc } = native;
	const setups = createSetupLock(native);
	const session = objc.call(
		objc.getClass('AVAudioSession')!,
		'sharedInstance',
	) as NativeObjectHandle;
	let held = false;
	let isMicChosen = false;
	// iOS can drop options it ignores, so both what was asked and what came of it are remembered.
	let asked: SessionConfig | undefined;
	let made: SessionConfig | undefined;

	const get = (property: string) => objc.invoke(session, property, []);

	function describePorts(path: `${'inputs' | 'outputs'}.${'portType' | 'portName'}`): string[] {
		const route = get('currentRoute') as NativeObjectHandle | null;

		return route ? (objc.invoke(route, 'valueForKeyPath:', [path]) as string[]) : [];
	}

	// New in iOS 26.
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

			// Holding a refused setup would keep Discord's own out too.
			if (!write(config)) return false;

			// Setting the same mode again shows whether the lock works.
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
			// Its own queue, because the main thread must not wait for JavaScript.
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
