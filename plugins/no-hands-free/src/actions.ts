import { running } from '~/lib/running';

/**
 * @description Records the mic the way a call does, and plays it back.
 */
export async function testMic(): Promise<void> {
	await running.micTest?.run();
}
