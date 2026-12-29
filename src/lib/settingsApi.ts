import { api } from './api';
import type { AppSettings } from './appSettings';

export const settingsApi = {
	read: () => api.get<AppSettings>('/api/settings'),
	save: (settings: AppSettings) => api.put<AppSettings>('/api/settings', settings)
};
