// The /audio-status command, for finding out why a call sounds wrong.
// Exports: registerStatus

import { commands } from '@unbound-app/api';

import { usesKrisp } from '~/flux/recorder';
import type { CallAudio } from '~/lib/call-audio';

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
