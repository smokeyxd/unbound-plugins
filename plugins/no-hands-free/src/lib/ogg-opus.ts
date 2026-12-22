// Moves Discord's recordings from Ogg to CAF, because iOS doesn't play every Ogg file. Nothing is re-encoded.
// Exports: oggOpusToCaf

// Opus counts time at 48 kHz, whatever was recorded.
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

// RFC 3533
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

// RFC 6716, section 3.1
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

function variableLength(value: number): number[] {
	const bytes = [value & 0x7f];

	for (let rest = value >> 7; rest > 0; rest >>= 7) bytes.unshift((rest & 0x7f) | 0x80);

	return bytes;
}

// CAF is big-endian and has 64-bit sizes. The upper half stays 0 here.
function chunk(type: string, content: Uint8Array): Uint8Array {
	const size = new DataView(new ArrayBuffer(8));

	size.setUint32(4, content.length);

	return join([ascii(type), new Uint8Array(size.buffer), content]);
}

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

	// The other fields stay 0. They don't apply to Opus.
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
		// Version 1, no flags.
		ascii('caff'),
		Uint8Array.of(0, 1, 0, 0),
		chunk('desc', join([new Uint8Array(rate.buffer), ascii('opus'), new Uint8Array(format.buffer)])),
		chunk('pakt', join([new Uint8Array(table.buffer), Uint8Array.from(entries)])),
		// Edit count, then the sound.
		chunk('data', join([new Uint8Array(4), ...packets])),
	]);
}
