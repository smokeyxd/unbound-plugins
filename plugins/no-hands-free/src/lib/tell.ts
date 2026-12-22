import { toasts } from '@unbound-app/api';
import { format, messages } from '@unbound-app/i18n';
import { settings } from '@unbound-app/settings';

import type { News } from '~/lib/call-audio';
import { RECORD_MS } from '~/lib/constants';
import type { TestNews } from '~/lib/mic-test';

type Wording = { title: string; content: string; duration?: number };

function wording(news: News): Wording {
	switch (news) {
		case 'ON':
			return { title: messages.ON, content: messages.ON_BODY };
		case 'ON_WITH_MIC':
			return { title: messages.ON, content: messages.ON_WITH_MIC_BODY };
		case 'ON_WITHOUT_MIC':
			return { title: messages.ON, content: messages.ON_WITHOUT_MIC_BODY };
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

function testWording(news: TestNews): Wording {
	switch (news.step) {
		case 'PREPARING':
			return { title: messages.PREPARING, content: messages.PREPARING_BODY };
		case 'TALK':
			return { title: messages.TALK, content: messages.TALK_BODY, duration: RECORD_MS };
		case 'PLAYING':
			return {
				title: messages.PLAYING,
				content: news.isSecondChoice
					? format('PLAYING_WITHOUT_MIC_BODY', { mic: news.mic })
					: format('PLAYING_BODY', { mic: news.mic }),
				duration: RECORD_MS,
			};
		case 'TEST_IN_CALL':
			return { title: messages.TEST_IN_CALL, content: messages.TEST_IN_CALL_BODY };
		case 'TEST_FAILED':
			return { title: messages.TEST_FAILED, content: messages.TEST_FAILED_BODY };
	}
}

function show(wording: Wording) {
	toasts.show({ id: addon.id, icon: 'HeadphonesIcon', ...wording });
}

/**
 * @description Shows what changed in a toast that replaces the last one, unless the user turned messages off.
 * @param news What changed.
 */
export function tell(news: News): void {
	if (settings.notify) show(wording(news));
}

/**
 * @description Leads the user through a mic test, also with messages turned off: they asked for it.
 * @param news Where the test is.
 */
export function tellTest(news: TestNews): void {
	show(testWording(news));
}
