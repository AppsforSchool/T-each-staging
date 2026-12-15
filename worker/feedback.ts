import type { IRequest } from 'itty-router'
import { LIMITS } from '../shared/limits'
import type { FeedbackItem } from '../shared/types'
import type { FsEnv } from './firestore'
import { fsBatch, fsGet, fsQuery } from './firestore'
import { fail } from './http'

// 意見・要望（意見箱）。送信は、ログインしている人なら誰でも。一覧を見られるのは、管理者だけ。
// 保存先（teach_feedback）は、Firestoreのルールに許可を書かない＝画面からは、読み書きできない。Workerだけが、扱う。

const recent = new Map<string, number[]>() // 送信頻度の簡易な制限（Workerのインスタンスごとの記憶。完全ではない）
const LIST_LIMIT = 200

/** POST /api/feedback — 意見・要望を送る（{ text }。500文字まで） */
export async function submitFeedback(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as { text?: unknown }
	const text = typeof body.text === 'string' ? body.text.trim() : ''
	if (!text) return fail(400, 'empty', '内容を入力してください')
	if (text.length > LIMITS.feedbackMaxChars) return fail(400, 'too_long', `${LIMITS.feedbackMaxChars}文字までです`)

	const nowMs = Date.now()
	const windowMs = LIMITS.feedbackRateLimit.windowSeconds * 1000
	const times = (recent.get(who.userId) ?? []).filter((t) => nowMs - t < windowMs)
	if (times.length >= LIMITS.feedbackRateLimit.max) return fail(429, 'rate_limited', '送信が多すぎます。しばらくしてから、もう一度お試しください')
	times.push(nowMs)
	recent.set(who.userId, times)

	await fsBatch(env, [
		{
			type: 'create',
			path: `teach_feedback/${crypto.randomUUID()}`,
			data: { userId: who.userId, text, createdAt: new Date(nowMs) },
		},
	])
	return Response.json({ ok: true }, { status: 201 })
}

/** POST /api/admin/feedback — 意見・要望の一覧（新しい順、200件まで）。管理者だけ。 */
export async function listFeedback(_request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const me = await fsGet(env, `users_random/${who.userId}`)
	if (me?.data.isAdmin !== true) return fail(403, 'forbidden', '管理者だけが、見られます')
	// 並べ替えは、ここ（メモリ上）で行う。Firestoreの並べ替えの設定（インデックス）を、増やさないため
	const rows = await fsQuery(env, 'teach_feedback', [], 400)
	const items: FeedbackItem[] = rows
		.map((r) => ({
			id: r.id,
			userId: typeof r.data.userId === 'string' ? r.data.userId : '',
			text: typeof r.data.text === 'string' ? r.data.text : '',
			createdAt: r.data.createdAt instanceof Date ? r.data.createdAt.toISOString() : '',
		}))
		.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
		.slice(0, LIST_LIMIT)
	return Response.json({ items })
}
