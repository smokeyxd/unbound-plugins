const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

/** Puts packets in one Ogg page. */
function createPage(packets: readonly Uint8Array[]): number[] {
	const sizes = packets.flatMap(({ length }) => [
		...Array.from({ length: Math.floor(length / 255) }, () => 255),
		length % 255,
	]);

	return [...ascii('OggS'), ...Array.from({ length: 22 }, () => 0), sizes.length, ...sizes].concat(
		packets.flatMap((packet) => [...packet]),
	);
}

/** An Opus packet with one frame of 20 ms, filled with `fill`. */
export const packet20 = (length: number, fill = 7) =>
	Uint8Array.from({ length }, (_, index) => (index ? fill : 31 << 3));

/** Makes an Ogg Opus file: a page for the head, one for the tags, then the sound. */
export function createOgg(
	pages: readonly (readonly Uint8Array[])[],
	{ channels = 1, preSkip = 312 } = {},
): Uint8Array {
	const head = [...ascii('OpusHead'), 1, channels, preSkip & 0xff, preSkip >> 8, 0, 0, 0, 0, 0, 0, 0];

	return Uint8Array.from([
		...createPage([Uint8Array.from(head)]),
		...createPage([Uint8Array.from(ascii('OpusTags'))]),
		...pages.flatMap(createPage),
	]);
}

/** Reads a CAF file the way Apple's documentation describes it. */
export function readCaf(caf: Uint8Array) {
	const view = new DataView(caf.buffer, caf.byteOffset, caf.byteLength);
	const text = (at: number) => String.fromCharCode(...caf.subarray(at, at + 4));
	const chunks = new Map<string, number>();

	for (let at = 8; at < caf.length; at += 12 + view.getUint32(at + 8)) chunks.set(text(at), at + 12);

	const desc = chunks.get('desc')!;
	const pakt = chunks.get('pakt')!;
	const framesPerPacket = view.getUint32(desc + 20);
	const count = view.getUint32(pakt + 4);
	let at = pakt + 24;
	let sound = chunks.get('data')! + 4;

	function variableLength(): number {
		let value = 0;

		for (;;) {
			const byte = caf[at++]!;

			value = value * 128 + (byte & 0x7f);

			if (byte < 128) return value;
		}
	}

	const packets = Array.from({ length: count }, () => {
		const size = variableLength();
		const frames = framesPerPacket || variableLength();
		const bytes = caf.slice(sound, sound + size);

		sound += size;

		return { bytes, frames };
	});

	return {
		type: text(0),
		rate: view.getFloat64(desc),
		format: text(desc + 8),
		framesPerPacket,
		channels: view.getUint32(desc + 24),
		validFrames: view.getUint32(pakt + 12),
		primingFrames: view.getUint32(pakt + 16),
		packets,
		/** Whether the file ends with the last packet. */
		isComplete: sound === caf.length,
	};
}
