// The plugin's settings. The button runs testMic from src/actions.ts.

import { defineSettings, setting } from '@unbound-app/settings/schema';

export default defineSettings({
	notify: setting.boolean({
		default: true,
		title: 'NOTIFY',
		subtitle: 'NOTIFY_SUBTITLE',
	}),
	everyCall: setting.boolean({
		default: false,
		title: 'EVERY_CALL',
		subtitle: 'EVERY_CALL_SUBTITLE',
	}),
	headphonesMic: setting.boolean({
		default: false,
		title: 'HEADPHONES_MIC',
		subtitle: 'HEADPHONES_MIC_SUBTITLE',
	}),
	testMic: setting.button({
		title: 'TEST_MIC',
		subtitle: 'TEST_MIC_SUBTITLE',
		action: 'testMic',
	}),
});
