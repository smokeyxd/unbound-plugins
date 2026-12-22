import type { NativeBridge, NativeFFISignature, NativePointer } from '@unbound-app/api/native';

/** Makes `AVAudioSession` ignore everyone who sets it up. */
export type SetupLock = {
	/** Returns `false`, changing nothing, where the methods can't be swapped. */
	lock(): boolean;
	unlock(): void;
};

const SESSION = 'AVAudioSession';
const SETUPS = [
	'setCategory:error:',
	'setCategory:withOptions:error:',
	'setCategory:mode:options:error:',
	'setCategory:mode:routeSharingPolicy:options:error:',
	'setMode:error:',
];

const RUNTIME = {
	objc_getClass: { returnType: 'pointer', args: ['cstring'] },
	class_getClassMethod: { returnType: 'pointer', args: ['pointer', 'selector'] },
	class_getInstanceMethod: { returnType: 'pointer', args: ['pointer', 'selector'] },
	class_addMethod: { returnType: 'bool', args: ['pointer', 'selector', 'pointer', 'cstring'] },
	method_getImplementation: { returnType: 'pointer', args: ['pointer'] },
	method_getTypeEncoding: { returnType: 'cstring', args: ['pointer'] },
	method_setImplementation: { returnType: 'pointer', args: ['pointer', 'pointer'] },
} satisfies Record<string, NativeFFISignature>;

type RuntimeFunction = keyof typeof RUNTIME;

/** The name the real method is kept under. */
const kept = (selector: string) => `noHandsFree_${selector}`;

/**
 * @description Locks the audio session by giving its setup methods the code of `+[NSNull supportsSecureCoding]`, which
 * only answers YES. Discord then believes each setup worked.
 *
 * Don't do this with `objc.hook`. The loader runs hooked methods in an autorelease pool of its own and saves only their
 * result, so an `NSError` they hand back through their last argument is freed before the caller gets it. The crash
 * report of version 1.0.0 points to that: https://github.com/marioparaschiv/unbound/issues/2673
 *
 * The real methods stay on the class under other names, where a reload of Discord's JavaScript can't lose them.
 * @param native The plugin's native bridge.
 * @returns The lock, open.
 */
export function createSetupLock({ ffi }: NativeBridge): SetupLock {
	const functions = new Map<RuntimeFunction, NativePointer>();

	for (const name of Object.keys(RUNTIME) as RuntimeFunction[]) {
		const pointer = ffi.symbol(name);

		if (pointer) functions.set(name, pointer);
	}

	const isSupported = functions.size === Object.keys(RUNTIME).length;

	// UNKNOWN: the result's type is the signature's `returnType`.
	function call<Result = NativePointer | null>(name: RuntimeFunction, ...args: unknown[]): Result {
		return ffi.call(functions.get(name)!, RUNTIME[name], ...args) as Result;
	}

	const method = (selector: string) =>
		call('class_getInstanceMethod', call('objc_getClass', SESSION), selector);

	function unlock() {
		if (!isSupported) return;

		for (const selector of SETUPS) {
			const real = method(kept(selector));

			if (real)
				call(
					'method_setImplementation',
					method(selector),
					call('method_getImplementation', real),
				);
		}
	}

	function lock(): boolean {
		if (!isSupported) return false;

		const answer = call(
			'class_getClassMethod',
			call('objc_getClass', 'NSNull'),
			'supportsSecureCoding',
		);

		if (!answer) return false;

		const answerYes = call('method_getImplementation', answer);

		for (const selector of SETUPS) {
			const setup = method(selector);

			if (!setup) continue;

			// Adds nothing when the real method is already kept.
			call(
				'class_addMethod',
				call('objc_getClass', SESSION),
				kept(selector),
				call('method_getImplementation', setup),
				call<string>('method_getTypeEncoding', setup),
			);
			call('method_setImplementation', setup, answerYes);
		}

		return true;
	}

	// A reload of Discord's JavaScript during a call leaves the lock closed.
	unlock();

	return { lock, unlock };
}
