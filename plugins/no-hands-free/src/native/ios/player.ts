import type { NativeBridge, NativeObjectHandle } from '@unbound-app/api/native';

import { oggOpusToCaf } from '~/lib/ogg-opus';

/** Plays what Discord recorded. */
export type Player = {
	/**
	 * Starts playing a recording, leaving out its first `skipMs`. Returns how long it takes in milliseconds. Throws when
	 * iOS can't play it.
	 */
	play(file: string, skipMs: number): number;
	stop(): void;
	/** Deletes a recording. */
	discard(file: string): void;
};

/** Discord names its files by path or by URL. */
function toPath(file: string): string {
	return file.startsWith('file://') ? decodeURIComponent(file.slice('file://'.length)) : file;
}

/**
 * @description Creates a player for recordings, over iOS's `AVAudioPlayer`.
 * @param native The plugin's native bridge.
 * @returns The player.
 */
export function createPlayer({ objc }: NativeBridge): Player {
	let player: NativeObjectHandle | undefined;

	return {
		play(file, skipMs) {
			const recording = objc.call(
				objc.getClass('NSData')!,
				'dataWithContentsOfFile:',
				toPath(file),
			) as Uint8Array | null;

			if (!recording) throw new Error(`There is no recording at ${file}.`);

			// Anything but Opus in Ogg goes to iOS the way it is.
			const playable = oggOpusToCaf(recording, skipMs) ?? recording;

			player = objc.create('AVAudioPlayer', 'initWithData:error:', [objc.data(playable), null]);

			if (objc.invoke(player, 'play', []) !== true)
				throw new Error("iOS didn't play the recording.");

			return Number(objc.invoke(player, 'duration', [])) * 1000;
		},

		stop() {
			if (player) objc.invoke(player, 'stop', []);

			player = undefined;
		},

		discard(file) {
			const files = objc.call(objc.getClass('NSFileManager')!, 'defaultManager');

			objc.invoke(files as NativeObjectHandle, 'removeItemAtPath:error:', [toPath(file), null]);
		},
	};
}
