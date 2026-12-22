import type { NativeBridge, NativePointer } from '@unbound-app/api/native';

/** Decides which audio unit Discord gets when it starts a call. */
export type AudioUnitSwap = {
	/** Gives the next call a plain unit. Returns `false`, changing nothing, when this Discord can't be swapped. */
	enable(): boolean;
	/** Gives calls Apple's voice unit again. */
	disable(): void;
	/** How many imports were repointed; `0` while the swap is off. */
	imports(): number;
};

const LOOKUP = 'AudioComponentFindNext';

// An AudioComponentDescription is five 32-bit fields: type, subtype, maker, then flags and mask, which stay 0.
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

/**
 * @description Swaps the audio unit of calls. Discord uses Apple's voice unit, and iOS puts any app using it into voice
 * chat mode, which has no A2DP. The plain RemoteIO unit has no such rule.
 *
 * Discord finds its unit through `AudioComponentFindNext`, so that import is pointed at a function that always answers
 * RemoteIO. It can't be a JavaScript callback: those answer NULL when JavaScript is busy for 100 ms, which would leave
 * the call silent. `std::get_unexpected` is a native function that returns whatever `std::set_unexpected` stored, and
 * C++ has no other use for that slot since exception specifications were removed.
 *
 * `ffi.rebind` repoints Apple's frameworks too, which changes nothing in them: on iPhones they jump to each other
 * directly (`StubOptimizer` in Apple's dyld). They do count as slots, so slots alone don't prove Discord was swapped.
 * @param native The plugin's native bridge.
 * @returns The swap, off until enabled.
 */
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

		// Reloading Discord's JavaScript can leave the last swap in place, and then nothing would be left to swap.
		ffi.restore(LOOKUP);

		const previous = store(remoteIO) as NativePointer | null;

		undo = () => {
			ffi.restore(LOOKUP);
			store(previous);
		};
		imports = ffi.rebind(LOOKUP, answer).slots;

		if (!imports) disable();

		return imports > 0;
	}

	return { enable, disable, imports: () => imports };
}
