import { commands } from '@unbound-app/api';

import { usesKrisp } from '~/flux/recorder';
import type { CallAudio } from '~/lib/call-audio';

/**
 * @description Adds `/audio-status`, which shows only the user how the current call is set up.
 * @param audio Where the status comes from.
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
