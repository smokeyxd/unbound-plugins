// What the buttons in the settings do.
// Exports: testMic

import { running } from '~/lib/running';

export async function testMic(): Promise<void> {
	await running.micTest?.run();
}
