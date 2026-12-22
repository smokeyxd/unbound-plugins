// The /audio-status command, for finding out why a call sounds wrong.
// Exports: registerStatus

import { commands } from '@unbound-app/api';

import { usesKrisp } from '~/flux/recorder';
import type { CallAudio } from '~/lib/call-audio';

/**
 * @description Adds `/audio-status`. Uses the MediaEngine store to tell whether Krisp is on.
 */
export function registerStatus(audio: CallAudio): void {
	commands.register({
		'audio-status': {
			description: 'STATUS_DESC',
			execute: () => ({
				ephemeral: true,
				content: `\`\`\`\n${[...audio.status(), `Krisp: ${usesKrisp() ? 'on' : 'off'}`].join('\n')}\n\`\`\``,
			}),
		},
	});
}
