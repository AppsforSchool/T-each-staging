import type { IRequest } from 'itty-router'
import { LIMITS } from '../shared/limits'
import type { NoticeItem, NoticeListResult, SentNoticeItem } from '../shared/types'
import { isAdminUser } from './admin'
import type { FsDoc, FsEnv } from './firestore'
import { fsBatch, fsDelete, fsGet, fsQuery, fsSet } from './firestore'
import { fail } from './http'

// お知らせ（管理者 → 利用者）。
//   teach_notices/{id}              … お知らせ本体（audience：'all'＝全員／'some'＝targetIds の人だけ）
//   teach_notice_seen/{ユーザーID}   … その人が「アラートで見た」いちばん新しいお知らせの日時（seenAt）
// どちらも、Firestoreのルールに許可を書かない＝画面からは、読み書きできない。Workerだけが、扱う（ルールの変更は、不要）。
//
// ★ ドキュメントIDは、「新しいものほど、辞書順で前」になるように付ける。
//   並べ替えの指定なしの検索は、IDの順に返るため、件数の上限（limit）をかけても、新しいものが、先に返る
//   （並べ替えの設定＝インデックスを、増やさずに済む）。

const MAX_MS = 9_999_999_999_999
const newId = (nowMs: number) => `${String(MAX_MS - nowMs).padStart(13, '0')}-${crypto.randomUUID().slice(0, 8)}`

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : '')
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function toItem(r: FsDoc): NoticeItem {
	return { id: r.id, title: str(r.data.title), text: str(r.data.text), createdAt: iso(r.data.createdAt), updateButton: r.data.updateButton === true }
}

const newestFirst = <T extends { createdAt: string }>(a: T, b: T) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)

// 「全員」宛ての一覧は、全員に共通。利用者ごとに毎回読むと、Firestoreの読み取りが増えるため、60秒だけ使い回す（送信・削除のときは、捨てる）。
const ALL_CACHE_KEY = () => new Request('https://t-each.invalid/notices-all')

async function noticesForAll(env: FsEnv): Promise<NoticeItem[]> {
	try {
		const hit = await caches.default.match(ALL_CACHE_KEY())
		if (hit) return (await hit.json()) as NoticeItem[]
	} catch {
		// キャッシュが使えない環境では、そのまま読む
	}
	const items = (await fsQuery(env, 'teach_notices', [['audience', 'all']], LIMITS.noticeListMax)).map(toItem)
	try {
		await caches.default.put(ALL_CACHE_KEY(), new Response(JSON.stringify(items), { headers: { 'Cache-Control': 'max-age=60' } }))
	} catch {
		// 同上
	}
	return items
}
const dropAllCache = () => caches.default.delete(ALL_CACHE_KEY()).catch(() => false)

/** POST /api/notices — 自分が受け取ったお知らせの一覧（新しい順）と、「見た」記録 */
export async function listNotices(_request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const [forAll, forMe, seen] = await Promise.all([
		noticesForAll(env),
		fsQuery(env, 'teach_notices', [['targetIds', who.userId, 'ARRAY_CONTAINS']], LIMITS.noticeListMax),
		fsGet(env, `teach_notice_seen/${who.userId}`),
	])
	const byId = new Map<string, NoticeItem>()
	for (const it of forAll) byId.set(it.id, it)
	for (const r of forMe) byId.set(r.id, toItem(r))
	const items = [...byId.values()].sort(newestFirst).slice(0, LIMITS.noticeListMax)
	const seenAt = seen ? iso(seen.data.seenAt) || null : null
	return Response.json({ items, seenAt } satisfies NoticeListResult)
}

/** POST /api/notices/seen — 「ここまで見た」を記録する（{ upTo: ISO形式の日時 }）。いまより古い記録には、戻さない */
export async function markNoticesSeen(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as { upTo?: unknown }
	const t = typeof body.upTo === 'string' ? new Date(body.upTo) : null
	if (!t || Number.isNaN(t.getTime())) return fail(400, 'bad_request', '日時が正しくありません')
	const upTo = new Date(Math.min(t.getTime(), Date.now()))
	const seen = await fsGet(env, `teach_notice_seen/${who.userId}`)
	const prev = seen?.data.seenAt
	if (prev instanceof Date && prev.getTime() >= upTo.getTime()) return Response.json({ ok: true })
	await fsSet(env, `teach_notice_seen/${who.userId}`, { seenAt: upTo })
	return Response.json({ ok: true })
}

// ---------------- 管理者 ----------------

/** POST /api/admin/notices/send — お知らせを送る（{ title?, text, audience: 'all' | 'some', targetIds? }） */
export async function sendNotice(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	if (!(await isAdminUser(env, who.userId))) return fail(403, 'forbidden', '管理者だけが、送れます')
	const body = (await request.json().catch(() => ({}))) as { title?: unknown; text?: unknown; audience?: unknown; targetIds?: unknown; updateButton?: unknown }
	const title = typeof body.title === 'string' ? body.title.trim() : ''
	const text = typeof body.text === 'string' ? body.text.trim() : ''
	if (!text) return fail(400, 'empty', '本文を入力してください')
	if (title.length > LIMITS.noticeTitleMaxChars) return fail(400, 'too_long', `件名は、${LIMITS.noticeTitleMaxChars}文字までです`)
	if (text.length > LIMITS.noticeMaxChars) return fail(400, 'too_long', `本文は、${LIMITS.noticeMaxChars}文字までです`)

	let audience: 'all' | 'some'
	let targetIds: string[] = []
	if (body.audience === 'all') {
		audience = 'all'
	} else if (body.audience === 'some') {
		audience = 'some'
		const raw = Array.isArray(body.targetIds) ? body.targetIds : []
		targetIds = [...new Set(raw.filter((x): x is string => typeof x === 'string' && x !== ''))]
		if (targetIds.length === 0) return fail(400, 'no_targets', '送る相手を選んでください')
		if (targetIds.length > LIMITS.noticeMaxTargets) return fail(400, 'too_many', `選べるのは、${LIMITS.noticeMaxTargets}人までです`)
	} else {
		return fail(400, 'bad_request', '送る相手の指定が正しくありません')
	}

	const nowMs = Date.now()
	await fsBatch(env, [
		{
			type: 'create',
			path: `teach_notices/${newId(nowMs)}`,
			data: { title, text, audience, targetIds, updateButton: body.updateButton === true, createdBy: who.userId, createdAt: new Date(nowMs) },
		},
	])
	await dropAllCache()
	return Response.json({ ok: true }, { status: 201 })
}

/** POST /api/admin/notices — 送信済みのお知らせの一覧（新しい順） */
export async function listSentNotices(_request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	if (!(await isAdminUser(env, who.userId))) return fail(403, 'forbidden', '管理者だけが、見られます')
	const rows = await fsQuery(env, 'teach_notices', [], LIMITS.noticeListMax)
	const items: SentNoticeItem[] = rows
		.map((r) => ({
			...toItem(r),
			audience: r.data.audience === 'all' ? ('all' as const) : ('some' as const),
			targetIds: Array.isArray(r.data.targetIds) ? r.data.targetIds.filter((x): x is string => typeof x === 'string') : [],
			createdBy: str(r.data.createdBy),
		}))
		.sort(newestFirst)
	return Response.json({ items })
}

/** POST /api/admin/notices/:id/delete — お知らせを削除する（受け取った人の履歴からも、消える） */
export async function deleteNotice(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	if (!(await isAdminUser(env, who.userId))) return fail(403, 'forbidden', '管理者だけが、削除できます')
	const id = String(request.params.id ?? '')
	if (!/^[0-9]{13}-[0-9a-f]{8}$/.test(id)) return fail(400, 'bad_request', 'IDが正しくありません')
	await fsDelete(env, `teach_notices/${id}`)
	await dropAllCache()
	return Response.json({ ok: true })
}

/** POST /api/admin/notices/seen — 利用者ごとの「ここまで見た」日時を、すべて返す（お知らせごとの閲覧状況を、画面で割り出すため） */
export async function listNoticeSeen(_request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	if (!(await isAdminUser(env, who.userId))) return fail(403, 'forbidden', '管理者だけが、見られます')
	const rows = await fsQuery(env, 'teach_notice_seen', [], 2000)
	const seen: Record<string, string> = {}
	for (const r of rows) {
		const t = iso(r.data.seenAt)
		if (t) seen[r.id] = t
	}
	return Response.json({ seen })
}
