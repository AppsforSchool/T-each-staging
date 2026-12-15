import type { IRequest } from 'itty-router'
import { LIMITS } from '../shared/limits'
import type { BoardEnv } from './board'
import { deleteBoardData } from './board'
import { signBoardToken } from './boardToken'
import type { FsData, FsEnv, FsOp } from './firestore'
import { fsBatch, fsDelete, fsGet, fsQuery } from './firestore'
import { isAdminUser } from './admin'
import { fail } from './http'
import { imgbbUpload, type ImgEnv, readImageFile } from './images'

// ボード（公開ホワイトボード）。1人が複数持てる。編集できるのは、つくった人だけ。見る人は、ログインしていれば誰でも、リアルタイムに見られて、コメントできる。
// 将来の「メモ」（1人だけの非公開ボード）は、同じ仕組みで、kind='memo'、visibility='private' として足す。
// このファイルの「見られるか」の判定は、visibility を必ず見ているので、メモを足しても、公開ホワイトボードとして漏れない。

const ID_PATTERN = /^[0-9a-f-]{36}$/
const BOARD_TOKEN_SECONDS = 300

const notFound = () => fail(404, 'not_found', 'ボードが見つかりません')

const recentMessages = new Map<string, number[]>()
const recentUploads = new Map<string, number[]>()

function throttle(map: Map<string, number[]>, key: string, max: number, windowMs: number): boolean {
	const nowMs = Date.now()
	const times = (map.get(key) ?? []).filter((t) => nowMs - t < windowMs)
	if (times.length >= max) return true
	times.push(nowMs)
	map.set(key, times)
	return false
}

/** 見られるボードだけを返す。公開なら、ログインしている人なら誰でも。非公開なら、つくった人だけ（allowAdmin のときは、管理者も） */
async function getViewableBoard(env: FsEnv, boardId: string, userId: string, allowAdmin = false) {
	if (!ID_PATTERN.test(boardId)) return null
	const doc = await fsGet(env, `teach_boards/${boardId}`)
	if (!doc) return null
	if (doc.data.visibility !== 'public' && doc.data.ownerId !== userId && !(allowAdmin && (await isAdminUser(env, userId)))) return null
	return doc
}

const isMemo = (data: FsData) => data.kind === 'memo'

/** 自分のボードだけを返す（編集・削除用） */
async function getOwnBoard(env: FsEnv, boardId: string, userId: string) {
	if (!ID_PATTERN.test(boardId)) return null
	const doc = await fsGet(env, `teach_boards/${boardId}`)
	return doc && doc.data.ownerId === userId ? doc : null
}

function cleanTitle(v: unknown): string | Response {
	const title = typeof v === 'string' ? v.trim() : ''
	if (!title) return fail(400, 'empty_title', 'ボードの名前を入力してください')
	if (title.length > LIMITS.boardTitleMaxChars) return fail(400, 'title_too_long', `名前は${LIMITS.boardTitleMaxChars}文字までです`)
	return title
}

/** POST /api/boards — 公開ホワイトボードをつくる（{ title }）。1人10枚まで。 */
export async function createBoard(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as { title?: unknown }
	const title = cleanTitle(body.title)
	if (title instanceof Response) return title

	const mine = await fsQuery(env, 'teach_boards', [['ownerId', who.userId], ['kind', 'whiteboard']], LIMITS.maxWhiteboardsPerUser + 1)
	if (mine.length >= LIMITS.maxWhiteboardsPerUser)
		return fail(409, 'board_limit', `公開ホワイトボードは、1人${LIMITS.maxWhiteboardsPerUser}枚までです。いらないものを削除してから、つくってください`)

	const boardId = crypto.randomUUID()
	const now = new Date()
	await fsBatch(env, [
		{
			type: 'create',
			path: `teach_boards/${boardId}`,
			data: {
				kind: 'whiteboard',
				visibility: 'public',
				title,
				ownerId: who.userId,
				createdAt: now,
				updatedAt: now,
				lastActivityAt: now,
				lastMessageAt: null,
				lastMessageBy: null,
			},
		},
	])
	return Response.json({ boardId }, { status: 201 })
}

/** POST /api/boards/:id/rename — 名前を変える（つくった人だけ） */
export async function renameBoard(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const boardId = String(request.params.id ?? '')
	const body = (await request.json().catch(() => ({}))) as { title?: unknown }
	const title = cleanTitle(body.title)
	if (title instanceof Response) return title
	const own = await getOwnBoard(env, boardId, who.userId)
	if (!own) return notFound()
	if (isMemo(own.data)) return fail(409, 'memo_fixed', '「自分のボード」の名前は、変えられません')
	await fsBatch(env, [{ type: 'set', path: `teach_boards/${boardId}`, data: { title, updatedAt: new Date() } }])
	return Response.json({ ok: true })
}

/** POST /api/boards/:id/messages — コメントを送る（見られる人なら、誰でも） */
export async function sendBoardMessage(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const boardId = String(request.params.id ?? '')
	const body = (await request.json().catch(() => ({}))) as { text?: unknown }
	const text = typeof body.text === 'string' ? body.text.trim() : ''
	if (!text) return fail(400, 'empty', 'コメントを入力してください')
	if (text.length > LIMITS.chatMessageMaxChars) return fail(400, 'too_long', `コメントは${LIMITS.chatMessageMaxChars}文字までです`)
	if (throttle(recentMessages, who.userId, LIMITS.chatRateLimit.max, LIMITS.chatRateLimit.windowSeconds * 1000))
		return fail(429, 'rate_limited', '送信が多すぎます。少し待ってから、もう一度お試しください')
	const target = await getViewableBoard(env, boardId, who.userId)
	if (!target || isMemo(target.data)) return notFound() // 「自分のボード」には、コメントは付けられない

	const now = new Date()
	await fsBatch(env, [
		{ type: 'set', path: `teach_boards/${boardId}`, data: { lastMessageAt: now, lastMessageBy: who.userId, updatedAt: now } },
		{
			type: 'create',
			path: `teach_boards/${boardId}/messages/${crypto.randomUUID()}`,
			data: { type: 'message', senderId: who.userId, text, kind: null, createdAt: now },
		},
	])
	return Response.json({ ok: true })
}

/** POST /api/boards/:id/messages/:messageId/delete — コメントを削除する（ボードをつくった人だけ。公開のコメント欄の荒らし対策） */
export async function deleteBoardMessage(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const boardId = String(request.params.id ?? '')
	const messageId = String(request.params.messageId ?? '')
	if (!ID_PATTERN.test(messageId) || !(await getOwnBoard(env, boardId, who.userId))) return notFound()
	await fsDelete(env, `teach_boards/${boardId}/messages/${messageId}`)
	return Response.json({ ok: true })
}

/** POST /api/boards/:id/board-token — ボードへの接続用トークン。つくった人は書き込み可、それ以外は、見るだけ（読み取り専用）。 */
export async function issueBoardsToken(request: IRequest, env: BoardEnv, who: { userId: string }): Promise<Response> {
	const boardId = String(request.params.id ?? '')
	const doc = await getViewableBoard(env, boardId, who.userId, true) // 管理者は、「自分のボード」も、読み取り専用で見られる
	if (!doc) return notFound()
	const readonly = doc.data.ownerId !== who.userId
	const exp = Math.floor(Date.now() / 1000) + BOARD_TOKEN_SECONDS
	const token = await signBoardToken({ roomId: boardId, userId: who.userId, readonly, exp }, env.BOARD_TOKEN_SECRET)
	return Response.json({ token, readonly, expiresIn: BOARD_TOKEN_SECONDS })
}

/** POST /api/boards/:id/images — ボードに追加する画像をアップロードする（つくった人だけ。枚数の上限なし）。削除用URLは、見る人が読めない場所に記録する。 */
export async function uploadBoardImage(request: IRequest, env: ImgEnv, who: { userId: string }): Promise<Response> {
	const boardId = String(request.params.id ?? '')
	if (!(await getOwnBoard(env, boardId, who.userId))) return notFound()
	if (throttle(recentUploads, who.userId, 20, 60_000))
		return fail(429, 'rate_limited', '画像の追加が多すぎます。少し待ってから、もう一度お試しください')

	const file = await readImageFile(request)
	if (file instanceof Response) return file
	const up = await imgbbUpload(env, file)
	if (up instanceof Response) return up
	await fsBatch(env, [
		{
			type: 'create',
			path: `teach_boards/${boardId}/images/${crypto.randomUUID()}`,
			data: { url: up.url, deleteUrl: up.deleteUrl, addedBy: who.userId, addedAt: new Date() },
		},
	])
	return Response.json({ url: up.url })
}

/** サブコレクションの文書を、まとめて処理する（1回400件、最大10回） */
async function drain(env: FsEnv, boardId: string, collectionId: string, toOps: (id: string, data: FsData) => FsOp[]): Promise<void> {
	for (let i = 0; i < 10; i++) {
		const rows = await fsQuery(env, collectionId, [], 400, `teach_boards/${boardId}`)
		if (rows.length === 0) return
		for (let j = 0; j < rows.length; j += 200) {
			await fsBatch(env, rows.slice(j, j + 200).flatMap((r) => toOps(r.id, r.data)))
		}
	}
}

/** POST /api/boards/:id/delete — ボードを削除する（つくった人だけ）。コメントも消し、画像の削除用URLは、あとで保存先から消すために残す。 */
export async function deleteBoard(request: IRequest, env: BoardEnv, who: { userId: string }): Promise<Response> {
	const boardId = String(request.params.id ?? '')
	const own = await getOwnBoard(env, boardId, who.userId)
	if (!own) return notFound()
	if (isMemo(own.data)) return fail(409, 'memo_fixed', '「自分のボード」は、削除できません')
	await drain(env, boardId, 'messages', (id) => [{ type: 'delete', path: `teach_boards/${boardId}/messages/${id}` }])
	const now = new Date()
	await drain(env, boardId, 'images', (id, data) => [
		{ type: 'create', path: `teach_orphaned_images/${id}`, data: { ...data, boardId, orphanedAt: now } },
		{ type: 'delete', path: `teach_boards/${boardId}/images/${id}` },
	])
	await fsBatch(env, [{ type: 'delete', path: `teach_boards/${boardId}` }])
	try {
		await deleteBoardData(env, boardId) // ボードのデータも消す（失敗しても、ボードの削除は、済んでいる）
	} catch (e) {
		console.error('deleteBoardData failed', e)
	}
	return Response.json({ ok: true })
}

// ---------------- 自分のボード（メモ） ----------------
// 1アカウントに1枚。自分だけが書ける。他の人には見えない（管理者は、読み取り専用で見られる）。
// teach_boards に kind='memo'・visibility='private' で保存する。公開ホワイトボードの一覧（kind='whiteboard'・visibility='public'）には、出ない。
// ドキュメントIDは、ユーザーIDから決まる（同じ人は、いつも同じID）。2か所から同時に開いても、2枚にはならない。

const MEMO_TITLE = '自分のボード'

async function memoIdFor(userId: string): Promise<string> {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`teach-memo:${userId}`))
	const h = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}` // UUIDと同じ形（36文字）
}

/** POST /api/memo — 自分のボードのIDを返す。まだなければ、つくる（何度呼んでも、同じ結果）。 */
export async function getOwnMemo(_request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const boardId = await memoIdFor(who.userId)
	if (!(await fsGet(env, `teach_boards/${boardId}`))) {
		const now = new Date()
		try {
			await fsBatch(env, [
				{
					type: 'create',
					path: `teach_boards/${boardId}`,
					data: {
						kind: 'memo',
						visibility: 'private',
						title: MEMO_TITLE,
						ownerId: who.userId,
						createdAt: now,
						updatedAt: now,
						lastActivityAt: now,
						lastMessageAt: null,
						lastMessageBy: null,
					},
				},
			])
		} catch (e) {
			// 同時に、別の窓口でつくられた場合は、そのまま使う
			if (!(await fsGet(env, `teach_boards/${boardId}`))) throw e
		}
	}
	return Response.json({ boardId })
}

/** POST /api/admin/memo — 管理者が、指定した人の「自分のボード」のIDを知る（{ userId }）。つくりはしない（読み取り専用で見るため）。 */
export async function getMemoForAdmin(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	if (!(await isAdminUser(env, who.userId))) return fail(403, 'forbidden', '管理者だけが、見られます')
	const body = (await request.json().catch(() => ({}))) as { userId?: unknown }
	const target = typeof body.userId === 'string' ? body.userId : ''
	if (!target) return fail(400, 'bad_request', 'ユーザーを指定してください')
	const boardId = await memoIdFor(target)
	if (!(await fsGet(env, `teach_boards/${boardId}`))) return fail(404, 'not_found', 'この人は、まだ「自分のボード」を開いていません')
	return Response.json({ boardId })
}
