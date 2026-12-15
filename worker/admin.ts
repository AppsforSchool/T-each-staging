import type { FsEnv } from './firestore'
import { fsGet } from './firestore'

/** 管理者か（users_random の isAdmin が true）。 */
export async function isAdminUser(env: FsEnv, userId: string): Promise<boolean> {
	const me = await fsGet(env, `users_random/${userId}`)
	return me?.data.isAdmin === true
}
