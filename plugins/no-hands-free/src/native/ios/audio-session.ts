import type { NativeBridge, NativeObjectHandle } from '@unbound-app/api/native';

import { DEFAULT_MODE, type SessionConfig } from '~/lib/session';

/** Changes what Discord asks of the session before iOS sees it. */
export type Rewrite = (asked: Partial<SessionConfig>) => Partial<SessionConfig>;

/** Discord's `AVAudioSession`. */
export type AudioSession = {
	read(): SessionConfig;
	write(config: SessionConfig): void;
	/** The port types sound comes out of, such as `BluetoothA2DPOutput`. */
	outputs(): string[];
	/** The port types sound is recorded from, such as `MicrophoneBuiltIn`. */
	inputs(): string[];
	/** Undoes a forced loudspeaker. */
	releaseSpeaker(): void;
	/** Runs `rewrite` before each setup Discord makes, on any thread. Returns how many setters it covers. */
	hookSetters(rewrite: Rewrite): number;
	/** Calls `listener` with iOS's reason after each route change. Returns a remover. */
	onRouteChange(listener: (reason: number) => void): () => void;
};

type Setter = { selector: string; category?: number; mode?: number; options?: number };

// Every way to set up a session, with the index of each part in its arguments.
const SETTERS: Setter[] = [
	{ selector: 'setCategory:withOptions:error:', category: 0, options: 1 },
	{ selector: 'setCategory:mode:options:error:', category: 0, mode: 1, options: 2 },
	{
		selector: 'setCategory:mode:routeSharingPolicy:options:error:',
		category: 0,
		mode: 1,
		options: 3,
	},
	{ selector: 'setMode:error:', mode: 0 },
];

/**
 * @description Opens Discord's `AVAudioSession`.
 * @param native The plugin's native bridge.
 * @returns What the plugin reads and changes on it.
 */
export function openAudioSession({ objc }: NativeBridge): AudioSession {
	const session = objc.call(
		objc.getClass('AVAudioSession')!,
		'sharedInstance',
	) as NativeObjectHandle;

	function ports(direction: 'inputs' | 'outputs'): string[] {
		const route = objc.invoke(session, 'currentRoute', []) as NativeObjectHandle | null;

		return route
			? (objc.invoke(route, 'valueForKeyPath:', [`${direction}.portType`]) as string[])
			: [];
	}

	return {
		read: () => ({
			category: String(objc.invoke(session, 'category', [])),
			mode: String(objc.invoke(session, 'mode', [])),
			options: Number(objc.invoke(session, 'categoryOptions', [])),
		}),

		write({ category, mode, options }) {
			const accepted = objc.invoke(session, 'setCategory:mode:options:error:', [
				category,
				mode,
				options,
				null,
			]);

			if (!accepted) logger.warn(`iOS refused ${category}, ${mode}, options ${options}.`);
		},

		outputs: () => ports('outputs'),
		inputs: () => ports('inputs'),

		releaseSpeaker() {
			objc.invoke(session, 'overrideOutputAudioPort:error:', [0, null]);
		},

		hookSetters(rewrite) {
			// A hook can only pass on an NSString it holds; a JavaScript string would arrive as nil.
			const defaultMode = objc.create('NSString', 'initWithString:', [DEFAULT_MODE]);
			let hooked = 0;

			for (const { selector, category, mode, options } of SETTERS) {
				try {
					objc.hook('AVAudioSession', selector, {
						before(context) {
							const { args } = context;
							const asked: Partial<SessionConfig> = {
								...(category !== undefined && { category: String(args[category]) }),
								...(mode !== undefined && { mode: String(args[mode]) }),
								...(options !== undefined && { options: Number(args[options]) }),
							};
							const wanted = rewrite(asked);

							if (mode !== undefined && wanted.mode !== asked.mode)
								context.replaceObjectArgument(mode, defaultMode);
							if (options !== undefined && wanted.options !== asked.options)
								context.replaceArgument(options, wanted.options);
						},
					});
					hooked++;
				} catch (error) {
					// The plugin still corrects the session after Discord sets it up.
					logger.info(`Could not hook ${selector}:`, error);
				}
			}

			return hooked;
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
