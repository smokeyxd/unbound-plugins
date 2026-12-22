// The audio session setups the plugin uses.
// Exports: fullQuality, allowHandsFree, PLAYBACK, isSameConfig, hasHeadphones, and iOS's names for things

export type SessionConfig = { category: string; mode: string; options: number };

export const PLAY_AND_RECORD = 'AVAudioSessionCategoryPlayAndRecord';
export const A2DP_PORT = 'BluetoothA2DPOutput';
export const HANDS_FREE_PORT = 'BluetoothHFP';

// AVAudioSessionCategoryOptions
const MIX_WITH_OTHERS = 0x1;
const ALLOW_HANDS_FREE = 0x4;
const DEFAULT_TO_SPEAKER = 0x8;
const ALLOW_A2DP = 0x20;
const HIGH_QUALITY_RECORDING = 0x80000;

// Mixed, because music that gets interrupted doesn't come back by itself.
export const PLAYBACK: SessionConfig = {
	category: 'AVAudioSessionCategoryPlayback',
	mode: 'AVAudioSessionModeDefault',
	options: MIX_WITH_OTHERS,
};

// Default mode, because iOS allows hands-free by itself in the chat modes.
// The AirPods mic needs iOS 26, and Apple doesn't support it in the EU.
export function fullQuality(options: number, withMic = false): SessionConfig {
	const kept = options & ~(ALLOW_HANDS_FREE | DEFAULT_TO_SPEAKER | HIGH_QUALITY_RECORDING);

	return {
		category: PLAY_AND_RECORD,
		mode: 'AVAudioSessionModeDefault',
		options: kept | ALLOW_A2DP | (withMic ? HIGH_QUALITY_RECORDING : 0),
	};
}

// iOS picks hands-free over A2DP when both are allowed.
export function allowHandsFree(config: SessionConfig): SessionConfig {
	return config.category === PLAY_AND_RECORD
		? { ...config, options: config.options | ALLOW_HANDS_FREE }
		: config;
}

export function isSameConfig(a: SessionConfig, b: SessionConfig): boolean {
	return a.category === b.category && a.mode === b.mode && a.options === b.options;
}

export function hasHeadphones(outputs: readonly string[]): boolean {
	return outputs.includes(A2DP_PORT) || outputs.includes(HANDS_FREE_PORT);
}
