import type { AppSettings } from './appSettings';

const createSettingsManager = () => {
	let open = $state(false);
	let lastSaved = $state<AppSettings | null>(null);

	return {
		get open() {
			return open;
		},
		get lastSaved() {
			return lastSaved;
		},
		show: () => {
			open = true;
		},
		hide: () => {
			open = false;
		},
		saved: (settings: AppSettings) => {
			lastSaved = settings;
		}
	};
};

export const settingsManager = createSettingsManager();
