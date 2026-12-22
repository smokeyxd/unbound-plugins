// Makes calls use Apple's plain audio unit (RemoteIO). Discord uses the voice unit, which forces hands-free.
// Exports: createAudioUnitSwap

import type { NativeBridge, NativePointer } from '@unbound-app/api/native';

export type AudioUnitSwap = {
	enable(): boolean;
	disable(): void;
	imports(): number;
};

const LOOKUP = 'AudioComponentFindNext';

// AudioComponentDescription: type, subtype, maker, flags, mask.
const DESCRIPTION_BYTES = 20;
const REMOTE_IO = ['auou', 'rioc', 'appl'];

function fourCharCode(code: string): number {
	return [...code].reduce((value, char) => value * 256 + char.charCodeAt(0), 0);
}

function findRemoteIO({ ffi }: NativeBridge): NativePointer | null {
	const lookup = ffi.symbol(LOOKUP);

	if (!lookup) return null;

	const description = ffi.alloc(DESCRIPTION_BYTES);

	try {
		REMOTE_IO.forEach((code, field) =>
			ffi.write(description, 'u32', fourCharCode(code), field * 4),
		);

		return ffi.call(
			lookup,
			{ returnType: 'pointer', args: ['pointer', 'pointer'] },
			null,
			description,
		) as NativePointer | null;
	} finally {
		ffi.free(description);
	}
}

// Discord finds its unit with AudioComponentFindNext. That gets swapped for get_unexpected, a C++ function that
// returns whatever set_unexpected stored, here RemoteIO. A JavaScript callback returns nothing when JavaScript
// is busy, and the call would be silent.
export function createAudioUnitSwap(native: NativeBridge): AudioUnitSwap {
	const { ffi } = native;
	let imports = 0;
	let undo: (() => void) | undefined;

	function disable() {
		undo?.();
		undo = undefined;
		imports = 0;
	}

	function enable(): boolean {
		if (undo) return true;

		const remoteIO = findRemoteIO(native);
		const answer = ffi.symbol('_ZSt14get_unexpectedv');
		const setAnswer = ffi.symbol('_ZSt14set_unexpectedPFvvE');

		if (!remoteIO || !answer || !setAnswer) return false;

		const store = (pointer: NativePointer | null) =>
			ffi.call(setAnswer, { returnType: 'pointer', args: ['pointer'] }, pointer);

		const previous = store(remoteIO) as NativePointer | null;

		undo = () => {
			ffi.restore(LOOKUP);
			store(previous);
		};
		// Counts Apple's own frameworks too, so it doesn't prove that Discord was swapped.
		imports = ffi.rebind(LOOKUP, answer).slots;

		if (!imports) disable();

		return imports > 0;
	}

	// In case Discord's JavaScript reloaded during a call.
	ffi.restore(LOOKUP);

	return { enable, disable, imports: () => imports };
}
