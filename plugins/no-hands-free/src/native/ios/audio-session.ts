import type { NativeBridge, NativeObjectHandle } from '@unbound-app/api/native';

import { isSameConfig, type SessionConfig } from '~/lib/session';
import { createSetupLock } from '~/native/ios/setup-lock';

/** Discord's `AVAudioSession`. */
export type AudioSession = {
	read(): SessionConfig;
	write(config: SessionConfig): void;
	/** Sets the session up and keeps it that way until `release`, whatever Discord asks for. */
	hold(config: SessionConfig): void;
	/** Lets Discord set the session up again. */
	release(): void;
	/** Whether Discord's setups are being ignored. */
	isHeld(): boolean;
	/** The port types sound comes out of, such as `BluetoothA2DPOutput`. */
	outputs(): string[];
	/** The port types sound is recorded from, such as `MicrophoneBuiltIn`. */
	inputs(): string[];
	/** How sound is recorded, to find out why a mic sounds wrong. */
	recording(): string;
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

	const get = (property: string) => objc.invoke(session, property, []);

	function ports(direction: 'inputs' | 'outputs'): string[] {
		const route = get('currentRoute') as NativeObjectHandle | null;

		return route
			? (objc.invoke(route, 'valueForKeyPath:', [`${direction}.portType`]) as string[])
			: [];
	}

	function read(): SessionConfig {
		return {
			category: String(get('category')),
			mode: String(get('mode')),
			options: Number(get('categoryOptions')),
		};
	}

	function write({ category, mode, options }: SessionConfig) {
		const accepted = objc.invoke(session, 'setCategory:mode:options:error:', [
			category,
			mode,
			options,
			null,
		]);

		if (!accepted) logger.warn(`iOS refused ${category}, ${mode}, options ${options}.`);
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

			if (!isSameConfig(read(), config)) write(config);

			// Asking for the mode it already has proves the lock answers, and changes nothing if it doesn't.
			held = setups.lock() && objc.invoke(session, 'setMode:error:', [config.mode, null]) === true;

			if (!held) release();
		},

		release,
		isHeld: () => held,
		outputs: () => ports('outputs'),
		inputs: () => ports('inputs'),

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
