import type { PageServerLoad } from './$types';
import { readAppSettings } from '$lib/server/appSettings';

export const load: PageServerLoad = async () => ({ settings: await readAppSettings() });
