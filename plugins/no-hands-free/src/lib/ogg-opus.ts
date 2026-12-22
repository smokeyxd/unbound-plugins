// Opus decodes at 48 kHz whatever was recorded, so its frames are counted at that rate.
const RATE = 48_000;
const FRAMES_PER_MS = RATE / 1000;

const PAGE_HEADER = 27;
const PAGE_SEGMENTS = 26;
const FULL_SEGMENT = 255;

const HEAD_CHANNELS = 9;
const HEAD_PRE_SKIP = 10;

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

function startsWith(bytes: Uint8Array, text: string): boolean {
	return ascii(text).every((byte, index) => bytes[index] === byte);
}

function join(parts: readonly Uint8Array[]): Uint8Array {
	const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
	let at = 0;

	for (const part of parts) {
		joined.set(part, at);
		at += part.length;
	}

	return joined;
}

/** Reads the packets out of an Ogg file, laid out as RFC 3533 says: pages of segments, where one below 255 bytes ends a packet. */
function readPackets(ogg: Uint8Array): Uint8Array[] {
	const packets: Uint8Array[] = [];
	let open: Uint8Array[] = [];
	let page = 0;

	while (startsWith(ogg.subarray(page), 'OggS')) {
		const table = page + PAGE_HEADER;
		const sizes = ogg.subarray(table, table + ogg[page + PAGE_SEGMENTS]!);

		page = table + sizes.length;

		for (const size of sizes) {
			open.push(ogg.subarray(page, page + size));
			page += size;

			if (size < FULL_SEGMENT) {
				packets.push(join(open));
				open = [];
			}
		}
	}

	return packets;
}

/** Counts the frames in an Opus packet from its first byte, or its first two, as RFC 6716 section 3.1 says. */
function countFrames(packet: Uint8Array): number {
	const [first = 0, second = 0] = packet;
	const config = first >> 3;
	let ms: number;

	if (config < 12) ms = [10, 20, 40, 60][config % 4]!;
	else if (config < 16) ms = [10, 20][config % 2]!;
	else ms = [2.5, 5, 10, 20][config % 4]!;

	const count = [1, 2, 2, second & 0x3f][first & 3]!;

	return ms * count * FRAMES_PER_MS;
}

/** CAF's variable-length integer: seven bits a byte, highest first, with the top bit set on all but the last. */
function variableLength(value: number): number[] {
	const bytes = [value & 0x7f];

	for (let rest = value >> 7; rest > 0; rest >>= 7) bytes.unshift((rest & 0x7f) | 0x80);

	return bytes;
}

/** Everything in CAF is big-endian. Its 64-bit sizes and counts fit in the lower half here. */
function chunk(type: string, content: Uint8Array): Uint8Array {
	const size = new DataView(new ArrayBuffer(8));

	size.setUint32(4, content.length);

	return join([ascii(type), new Uint8Array(size.buffer), content]);
}

/**
 * @description Moves a recording from an Ogg file, which is what Discord makes, into Apple's own CAF. iOS has long played
 * Opus from CAF, while Ogg depends on its version and even on how long the recording is. The sound is the same: nothing
 * is decoded.
 * @param ogg The recording.
 * @param skipMs How much to leave out at the start.
 * @returns The CAF file, or `undefined` when it isn't Opus in Ogg.
 */
export function oggOpusToCaf(ogg: Uint8Array, skipMs = 0): Uint8Array | undefined {
	// The second packet holds tags.
	const [head, , ...recorded] = readPackets(ogg);

	if (!head || !startsWith(head, 'OpusHead')) return undefined;

	let skipped = 0;
	const packets = recorded.filter((packet) => {
		if (skipped >= skipMs * FRAMES_PER_MS) return packet.length > 0;

		skipped += countFrames(packet);

		return false;
	});

	if (!packets.length) return undefined;

	const frames = packets.map(countFrames);
	const constant = frames.every((count) => count === frames[0]) ? frames[0]! : 0;
	const preSkip = head[HEAD_PRE_SKIP]! | (head[HEAD_PRE_SKIP + 1]! << 8);
	const total = frames.reduce((sum, count) => sum + count, 0);

	const rate = new DataView(new ArrayBuffer(8));
	const format = new DataView(new ArrayBuffer(20));

	// The flags, bytes per packet and bits per channel stay 0: they vary, or don't apply to Opus.
	rate.setFloat64(0, RATE);
	format.setUint32(8, constant);
	format.setUint32(12, head[HEAD_CHANNELS]!);

	const table = new DataView(new ArrayBuffer(24));

	table.setUint32(4, packets.length);
	table.setUint32(12, Math.max(total - preSkip, 0));
	table.setUint32(16, preSkip);

	const entries = packets.flatMap((packet, index) => [
		...variableLength(packet.length),
		...(constant ? [] : variableLength(frames[index]!)),
	]);

	return join([
		// The type, version 1, no flags.
		ascii('caff'),
		Uint8Array.of(0, 1, 0, 0),
		chunk('desc', join([new Uint8Array(rate.buffer), ascii('opus'), new Uint8Array(format.buffer)])),
		chunk('pakt', join([new Uint8Array(table.buffer), Uint8Array.from(entries)])),
		// The sound comes after the number of times it was edited.
		chunk('data', join([new Uint8Array(4), ...packets])),
	]);
}
