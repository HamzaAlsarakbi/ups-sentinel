import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { buildState } from '$lib/server/ups';

export const GET: RequestHandler = () => json(buildState());
