// Tests swapping the audio unit.

import type { NativeBridge } from '@unbound-app/api/native';
import { expect, test } from 'bun:test';

import { createAudioUnitSwap } from '~/native/ios/audio-unit';

import { createPhone } from '../helpers/iphone';

test("a swap left on by a reload of Discord's JavaScript is taken off on the next start", () => {
	const phone = createPhone();
	const bridge = phone.native as unknown as NativeBridge;

	createAudioUnitSwap(bridge).enable();
	createAudioUnitSwap(bridge);
	phone.discord.recordVoiceMessage();

	expect(phone.state.unit).toBe('vpio');
});
