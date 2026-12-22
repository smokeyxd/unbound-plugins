/** How an `AVAudioSession` is set up. */
export type SessionConfig = { category: string; mode: string; options: number };

export const PLAY_AND_RECORD = 'AVAudioSessionCategoryPlayAndRecord';
export const A2DP_PORT = 'BluetoothA2DPOutput';
export const HANDS_FREE_PORT = 'BluetoothHFP';

// Bits of AVAudioSessionCategoryOptions.
const ALLOW_HANDS_FREE = 0x4;
const DEFAULT_TO_SPEAKER = 0x8;
const ALLOW_A2DP = 0x20;

/**
 * @description Builds the setup in which Bluetooth headphones play over A2DP while the iPhone's mic records. It is in
 * the default mode because iOS allows hands-free by itself in the chat modes, and prefers it.
 * @param options What Discord allows in calls. Its other choices, such as playing along with music, are kept.
 * @returns The setup.
 */
export function fullQuality(options: number): SessionConfig {
	return {
		category: PLAY_AND_RECORD,
		mode: 'AVAudioSessionModeDefault',
		options: (options & ~(ALLOW_HANDS_FREE | DEFAULT_TO_SPEAKER)) | ALLOW_A2DP,
	};
}

/**
 * @description Lets hands-free back into a session setup. iOS prefers it over A2DP when both are allowed.
 * @param config The current setup.
 * @returns The setup with hands-free allowed.
 */
export function allowHandsFree(config: SessionConfig): SessionConfig {
	return config.category === PLAY_AND_RECORD
		? { ...config, options: config.options | ALLOW_HANDS_FREE }
		: config;
}

/**
 * @description Compares two session setups.
 * @param a One setup.
 * @param b The other.
 * @returns Whether they are the same.
 */
export function isSameConfig(a: SessionConfig, b: SessionConfig): boolean {
	return a.category === b.category && a.mode === b.mode && a.options === b.options;
}

/**
 * @description Tells whether sound comes out of Bluetooth headphones, in either quality.
 * @param outputs The port types of the current route.
 * @returns Whether one of them is Bluetooth.
 */
export function hasHeadphones(outputs: readonly string[]): boolean {
	return outputs.includes(A2DP_PORT) || outputs.includes(HANDS_FREE_PORT);
}
