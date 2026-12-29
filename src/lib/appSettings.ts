export type AppSettings = {
	autoSaveEnabled: boolean;
	autoSaveIntervalSeconds: number;
	saveOnLeaveEnabled: boolean;
};

export const defaultAppSettings: AppSettings = {
	autoSaveEnabled: true,
	autoSaveIntervalSeconds: 60,
	saveOnLeaveEnabled: true
};

export const autoSaveIntervalLimits = { minimum: 5, maximum: 3600 };

const readBoolean = (value: unknown, key: string, context: string): boolean => {
	if (typeof value !== 'boolean') {
		throw new Error(
			`${context}: setting "${key}" must be true or false, got ${JSON.stringify(value)}`
		);
	}
	return value;
};

const readInterval = (value: unknown, context: string): number => {
	const { minimum, maximum } = autoSaveIntervalLimits;
	if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
		throw new Error(
			`${context}: setting "autoSaveIntervalSeconds" must be a whole number of seconds from ` +
				`${minimum} to ${maximum}, got ${JSON.stringify(value)}`
		);
	}
	return value;
};

export const validateAppSettings = (candidate: unknown, context: string): AppSettings => {
	const fields =
		candidate && typeof candidate === 'object' ? (candidate as Record<string, unknown>) : null;
	if (!fields) {
		throw new Error(`${context}: settings must be an object, got ${JSON.stringify(candidate)}`);
	}
	return {
		autoSaveEnabled: readBoolean(
			fields.autoSaveEnabled ?? defaultAppSettings.autoSaveEnabled,
			'autoSaveEnabled',
			context
		),
		autoSaveIntervalSeconds: readInterval(
			fields.autoSaveIntervalSeconds ?? defaultAppSettings.autoSaveIntervalSeconds,
			context
		),
		saveOnLeaveEnabled: readBoolean(
			fields.saveOnLeaveEnabled ?? defaultAppSettings.saveOnLeaveEnabled,
			'saveOnLeaveEnabled',
			context
		)
	};
};

export const parseAppSettings = (
	stored: string | null | undefined,
	context: string
): AppSettings => {
	let parsed: unknown;
	if (!stored) {
		return { ...defaultAppSettings };
	}
	try {
		parsed = JSON.parse(stored);
	} catch (caught) {
		throw new Error(`${context}: stored settings are not valid JSON: ${String(caught)}`, {
			cause: caught
		});
	}
	return validateAppSettings(parsed, context);
};
