import { toasts } from '@unbound-app/api';
import { messages } from '@unbound-app/i18n';
import { settings } from '@unbound-app/settings';

import type { News } from '~/lib/call-audio';

function wording(news: News) {
	switch (news) {
		case 'ON':
			return { title: messages.ON, content: messages.ON_BODY };
		case 'REJOIN':
			return { title: messages.REJOIN, content: messages.REJOIN_BODY };
		case 'DISCONNECTED':
			return { title: messages.DISCONNECTED, content: messages.DISCONNECTED_BODY };
		case 'GAVE_UP':
			return { title: messages.GAVE_UP, content: messages.GAVE_UP_BODY };
		case 'UNSUPPORTED':
			return { title: messages.UNSUPPORTED, content: messages.UNSUPPORTED_BODY };
	}
}

/**
 * @description Shows what changed in a toast that replaces the last one, unless the user turned messages off.
 * @param news What changed.
 */
export function tell(news: News): void {
	if (settings.notify) toasts.show({ id: addon.id, icon: 'HeadphonesIcon', ...wording(news) });
}
