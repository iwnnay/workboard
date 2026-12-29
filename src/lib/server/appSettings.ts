import { eq } from 'drizzle-orm';
import { db } from './db';
import { appSetting } from './db/schema';
import { badRequest } from './http';
import { parseAppSettings, validateAppSettings, type AppSettings } from '$lib/appSettings';

const singletonId = 'singleton';

export const readAppSettings = async (): Promise<AppSettings> => {
	const context = 'reading app settings from the app_setting table';
	const row = await db.query.appSetting.findFirst({ where: eq(appSetting.id, singletonId) });
	return parseAppSettings(row?.settings, context);
};

export const saveAppSettings = async (candidate: unknown): Promise<AppSettings> => {
	const context = 'saving app settings';
	const updatedAt = new Date().toISOString();
	let settings: AppSettings;
	try {
		settings = validateAppSettings(candidate, context);
	} catch (caught) {
		const error = badRequest(caught instanceof Error ? caught.message : String(caught));
		error.cause = caught;
		throw error;
	}
	await db
		.insert(appSetting)
		.values({ id: singletonId, settings: JSON.stringify(settings), updatedAt })
		.onConflictDoUpdate({
			target: appSetting.id,
			set: { settings: JSON.stringify(settings), updatedAt }
		});
	return settings;
};
