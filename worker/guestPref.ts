import type { IRequest } from 'itty-router'
import type { FsEnv } from './firestore'
import { fsGet, fsSet } from './firestore'
import { fail } from './http'

// 「未ログインの人からの依頼を、受け付けるか」の設定。teach_guest_prefs/{ユーザーID}：{ accept: boolean, updatedAt }
// 書き込み・読み取りは、Workerだけ（Firestoreのルールには、書かない＝画面からは触れない）。
// ドキュメントがない（＝まだ選んでいない）あいだは、「受け付けない」として扱う。

/** POST /api/guest-pref — 自分の設定を返す（accept：true／false／null＝まだ選んでいない） */
export async function getGuestPref(_request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const doc = await fsGet(env, `teach_guest_prefs/${who.userId}`)
	const v = doc?.data.accept
	return Response.json({ accept: v === true ? true : v === false ? false : null })
}

/** POST /api/guest-pref/set — 設定を保存する（{ accept: boolean }） */
export async function setGuestPref(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as { accept?: unknown }
	if (typeof body.accept !== 'boolean') return fail(400, 'bad_request', '設定が正しくありません')
	await fsSet(env, `teach_guest_prefs/${who.userId}`, { accept: body.accept, updatedAt: new Date() })
	return Response.json({ accept: body.accept })
}
