// Plays the recording of the mic test, and deletes it.
// Exports: createPlayer

import type { NativeBridge, NativeObjectHandle } from '@unbound-app/api/native';

import { oggOpusToCaf } from '~/lib/ogg-opus';

export type Player = {
	play(file: string, skipMs: number): number;
	stop(): void;
	discard(file: string): void;
};

function toPath(file: string): string {
	return file.startsWith('file://') ? decodeURIComponent(file.slice('file://'.length)) : file;
}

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
