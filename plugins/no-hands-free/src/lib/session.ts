/** How an `AVAudioSession` is set up. A setter may give only some of it. */
export type SessionConfig = { category: string; mode: string; options: number };

export const DEFAULT_MODE = 'AVAudioSessionModeDefault';
export const A2DP_PORT = 'BluetoothA2DPOutput';
export const HANDS_FREE_PORT = 'BluetoothHFP';

const PLAY_AND_RECORD = 'AVAudioSessionCategoryPlayAndRecord';

// iOS allows hands-free by itself in these modes, whatever the options say.
const CALL_MODES = [
	'AVAudioSessionModeVoiceChat',
	'AVAudioSessionModeVideoChat',
	'AVAudioSessionModeGameChat',
];

// Bits of AVAudioSessionCategoryOptions.
const ALLOW_HANDS_FREE = 0x4;
const DEFAULT_TO_SPEAKER = 0x8;
const ALLOW_A2DP = 0x20;

/**
 * @description Changes a session setup so Bluetooth headphones keep playing over A2DP while the iPhone's mic records.
 * @param config What Discord asked for. Parts it left out stay out.
 * @param headphones Whether Bluetooth headphones are connected. The speaker option beats them, so it goes only then.
 * @returns The setup to use instead.
 */
export function fullQuality<Config extends Partial<SessionConfig>>(
	config: Config,
	headphones: boolean,
): Config {
	const next = { ...config };

	if (config.mode !== undefined && CALL_MODES.includes(config.mode)) next.mode = DEFAULT_MODE;

	if (config.category === PLAY_AND_RECORD && config.options !== undefined) {
		const removed = ALLOW_HANDS_FREE | (headphones ? DEFAULT_TO_SPEAKER : 0);

		next.options = (config.options & ~removed) | ALLOW_A2DP;
	}

	return next;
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
