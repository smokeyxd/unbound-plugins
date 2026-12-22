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
});
