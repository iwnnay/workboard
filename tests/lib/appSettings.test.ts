import { describe, expect, it } from 'vitest';
import { defaultAppSettings, parseAppSettings, validateAppSettings } from '$lib/appSettings';

describe('parseAppSettings', () => {
	it('uses the defaults when nothing is stored', () => {
		expect(parseAppSettings(null, 'test')).toEqual(defaultAppSettings);
		expect(parseAppSettings('{}', 'test')).toEqual(defaultAppSettings);
	});

	it('keeps stored values and fills in missing ones', () => {
		expect(parseAppSettings('{"autoSaveEnabled":false}', 'test')).toEqual({
			...defaultAppSettings,
			autoSaveEnabled: false
		});
	});

	it('names the operation when the stored text is not JSON', () => {
		expect(() => parseAppSettings('{nope', 'reading settings')).toThrow(/reading settings/);
	});
});

describe('validateAppSettings', () => {
	it('accepts every setting', () => {
		const settings = {
			autoSaveEnabled: false,
			autoSaveIntervalSeconds: 30,
			saveOnLeaveEnabled: false
		};
		expect(validateAppSettings(settings, 'test')).toEqual(settings);
	});

	it('refuses an interval outside the limits or with a fraction', () => {
		expect(() => validateAppSettings({ autoSaveIntervalSeconds: 1 }, 'test')).toThrow(
			/autoSaveIntervalSeconds.*got 1/
		);
		expect(() => validateAppSettings({ autoSaveIntervalSeconds: 7200 }, 'test')).toThrow(
			/got 7200/
		);
		expect(() => validateAppSettings({ autoSaveIntervalSeconds: 12.5 }, 'test')).toThrow(
			/got 12.5/
		);
	});

	it('refuses a switch that is not true or false', () => {
		expect(() => validateAppSettings({ saveOnLeaveEnabled: 'yes' }, 'test')).toThrow(
			/saveOnLeaveEnabled.*"yes"/
		);
	});
});
