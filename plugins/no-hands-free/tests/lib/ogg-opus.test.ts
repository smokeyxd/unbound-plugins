// Tests moving a recording from Ogg to CAF.

import { expect, test } from 'bun:test';

import { oggOpusToCaf } from '~/lib/ogg-opus';

import { createOgg, packet20, readCaf } from '../helpers/ogg';

const convert = (...args: Parameters<typeof oggOpusToCaf>) => readCaf(oggOpusToCaf(...args)!);

test('moves every packet over untouched, across pages and past 255 bytes', () => {
	const packets = [packet20(3), packet20(100), packet20(255), packet20(300), packet20(1275)];
	const caf = convert(createOgg([packets.slice(0, 2), packets.slice(2)], { channels: 2 }));

	expect(caf.packets.map(({ bytes }) => bytes)).toEqual(packets);
	expect(caf).toMatchObject({
		type: 'caff',
		rate: 48000,
		format: 'opus',
		framesPerPacket: 960,
		channels: 2,
		validFrames: 5 * 960 - 312,
		primingFrames: 312,
		isComplete: true,
	});
});

test('gives each packet its own length when they differ', () => {
	// SILK 60 ms, hybrid 10 ms, CELT 2.5 ms, two of CELT 20 ms, three of SILK 10 ms.
	const firstBytes = [[3 << 3], [12 << 3], [16 << 3], [(19 << 3) | 1], [3, 3]];
	const packets = firstBytes.map((bytes) => Uint8Array.from([...bytes, 9, 9]));

	const caf = convert(createOgg([packets]));

	expect(caf.framesPerPacket).toBe(0);
	expect(caf.packets.map(({ frames }) => frames / 48)).toEqual([60, 10, 2.5, 40, 30]);
	expect(caf.isComplete).toBe(true);
});

test('leaves out the start when asked to', () => {
	const packets = Array.from({ length: 10 }, (_, index) => packet20(5, index));

	expect(convert(createOgg([packets]), 90).packets.map(({ bytes }) => bytes)).toEqual(
		packets.slice(5),
	);
});

test.each([
	['another file', Uint8Array.from([1, 2, 3])],
	['nothing', new Uint8Array()],
	['a recording without sound', createOgg([])],
	['another format in Ogg', createOgg([[packet20(5)]]).map((byte) => (byte === 0x75 ? 0x76 : byte))],
])('takes %s for what it is', (_what, file) => {
	expect(oggOpusToCaf(file)).toBeUndefined();
});
