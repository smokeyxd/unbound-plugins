// Keeps Discord from changing the audio session during a call.
// Exports: createSetupLock

import type { NativeBridge, NativeFFISignature, NativePointer } from '@unbound-app/api/native';

export type SetupLock = {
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

// The real methods are saved under this name.
const kept = (selector: string) => `noHandsFree_${selector}`;

// The setup methods get the code of +[NSNull supportsSecureCoding], which only returns YES, so Discord thinks
// they worked. Don't use objc.hook for this: it frees the error they return. The 1.0.0 crash points to that
// (marioparaschiv/unbound#2673).
export function createSetupLock({ ffi }: NativeBridge): SetupLock {
	const functions = new Map<RuntimeFunction, NativePointer>();

	for (const name of Object.keys(RUNTIME) as RuntimeFunction[]) {
		const pointer = ffi.symbol(name);

		if (pointer) functions.set(name, pointer);
	}

	const isSupported = functions.size === Object.keys(RUNTIME).length;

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

			// Does nothing if the real method is already saved.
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

	// In case Discord's JavaScript reloaded during a call.
	unlock();

	return { lock, unlock };
}
