import type { IRequest } from 'itty-router'
import { LIMITS } from '../shared/limits'
import type { RoomType, SystemKind } from '../shared/types'
import type { BoardEnv } from './board'
import { deleteBoardData } from './board'
import { signBoardToken } from './boardToken'
import type { FsData, FsEnv, FsOp } from './firestore'
import { fsBatch, fsGet, fsQuery } from './firestore'
import { isAdminUser } from './admin'
import { fail } from './http'
import { imgbbUpload, type ImgEnv, readImageFile } from './images'

// ルーム（メンバー制）。個人（1対1）とグループ。ルームの状態の変更と、チャット・画像の書き込みは、すべてここ（Worker）を通す。
// ボードは、1対1のセッションと同じ仕組み（tldraw sync）。ルームのIDを、ボードの部屋のIDとして使う。

const ID_PATTERN = /^[0-9a-f-]{36}$/
const BOARD_TOKEN_SECONDS = 300

const notFound = () => fail(404, 'not_found', 'ルームが見つかりません')

type Room = {
	type: RoomType
	name: string
	hostId: string
	memberIds: string[]
	invitedIds: string[]
	declinedIds: string[]
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const uniq = (a: string[]) => [...new Set(a)]

function readRoom(data: FsData): Room {
	return {
		type: data.type === 'group' ? 'group' : 'direct',
		name: typeof data.name === 'string' ? data.name : '',
		hostId: typeof data.hostId === 'string' ? data.hostId : '',
		memberIds: strs(data.memberIds),
		invitedIds: strs(data.invitedIds),
		declinedIds: strs(data.declinedIds),
	}
}

/** 参加・招待・辞退の3つの名簿から、一覧とルールに使う visibleIds を含む、書き込み用の値をつくる */
function lists(members: string[], invited: string[], declined: string[]): FsData {
	const m = uniq(members)
	const i = uniq(invited).filter((x) => !m.includes(x))
	const d = uniq(declined).filter((x) => !m.includes(x) && !i.includes(x))
	return { memberIds: m, invitedIds: i, declinedIds: d, visibleIds: uniq([...m, ...i]) }
}

const userExists = async (env: FsEnv, id: string) => !!(await fsGet(env, `users_random/${id}`))

/** 出来事をチャットに残す（システムメッセージ）。ルームの最終メッセージ時刻も更新して、新着として扱う */
function systemMessage(roomId: string, kind: SystemKind, senderId: string, now: Date): { op: FsOp; patch: FsData } {
	return {
		op: {
			type: 'create',
			path: `teach_rooms/${roomId}/messages/${crypto.randomUUID()}`,
			data: { type: 'system', senderId, text: '', kind, createdAt: now },
		},
		patch: { lastMessageAt: now, lastMessageBy: senderId, lastActivityAt: now },
	}
}

type Plan = { update: FsData; message?: { kind: SystemKind; senderId: string }; res: Response }

/**
 * ルームを読み、計画（更新内容）を作って、書き込む。同時に別の更新が入っていたら、読み直して数回までやり直す。
 * plan が Response なら、そのまま返す（エラーなど）。
 */
async function mutateRoom(
	env: FsEnv,
	roomId: string,
	plan: (room: Room, now: Date) => Plan | Response | Promise<Plan | Response>
): Promise<Response> {
	if (!ID_PATTERN.test(roomId)) return notFound()
	for (let attempt = 0; attempt < 3; attempt++) {
		const doc = await fsGet(env, `teach_rooms/${roomId}`)
		if (!doc) return notFound()
		const now = new Date()
		const p = await plan(readRoom(doc.data), now)
		if (p instanceof Response) return p
		const update: FsData = { ...p.update, updatedAt: now }
		const ops: FsOp[] = []
		if (p.message) {
			const m = systemMessage(roomId, p.message.kind, p.message.senderId, now)
			Object.assign(update, m.patch)
			ops.push(m.op)
		}
		ops.unshift({ type: 'set', path: `teach_rooms/${roomId}`, data: update, ifUpdateTime: doc.updateTime })
		try {
			await fsBatch(env, ops)
			return p.res
		} catch (e) {
			console.error('mutateRoom failed', attempt, e)
		}
	}
	return fail(409, 'conflict', '更新できませんでした。もう一度お試しください')
}

// ---------------------------------------------------------------------------------------
// ルームをつくる
// ---------------------------------------------------------------------------------------

/**
 * POST /api/rooms — グループのルームを始める。{ type: 'group', name, inviteeIds: [自分以外の2人以上] }
 * （個人のルームは、つくれない。個人とのやり取りは、依頼（セッション）から始める）
 */
export async function createRoom(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as {
		type?: unknown
		partnerId?: unknown
		inviteeIds?: unknown
		name?: unknown
	}
	const me = who.userId

	// ---- 個人 ----
	// 個人（1対1）とのやり取りは、依頼（セッション）から始める。個人のルームは、新しくつくれない。
	if (body.type === 'direct') return fail(400, 'direct_unsupported', '個人とのやり取りは、「依頼」から始めてください')

	// ---- グループ ----
	if (body.type === 'group') {
		const name = typeof body.name === 'string' ? body.name.trim() : ''
		if (!name) return fail(400, 'empty_name', 'グループの名前を入力してください')
		if (name.length > LIMITS.groupNameMaxChars)
			return fail(400, 'name_too_long', `名前は${LIMITS.groupNameMaxChars}文字までです`)
		const inviteeIds = uniq(strs(body.inviteeIds)).filter((id) => id !== me)
		if (inviteeIds.length < LIMITS.groupMinInvitees)
			return fail(400, 'too_few', `自分以外に、${LIMITS.groupMinInvitees}人以上を選んでください`)
		if (inviteeIds.length + 1 > LIMITS.groupMaxMembers)
			return fail(400, 'too_many', `人数は、自分を含めて${LIMITS.groupMaxMembers}人までです`)
		const exists = await Promise.all(inviteeIds.map((id) => userExists(env, id)))
		if (exists.some((x) => !x)) return fail(404, 'no_user', '見つからないユーザーが含まれています')

		const roomId = crypto.randomUUID()
		const now = new Date()
		await fsBatch(env, [
			{
				type: 'create',
				path: `teach_rooms/${roomId}`,
				data: {
					type: 'group',
					name,
					hostId: me,
					...lists([me], inviteeIds, []),
					directKey: null,
					createdAt: now,
					updatedAt: now,
					lastActivityAt: now,
					lastMessageAt: null,
					lastMessageBy: null,
					lastRead: {},
				},
			},
		])
		return Response.json({ roomId, existing: false }, { status: 201 })
	}

	return fail(400, 'bad_type', 'ルームの種類が正しくありません')
}

// ---------------------------------------------------------------------------------------
// 招待への返事・退出
// ---------------------------------------------------------------------------------------

/** POST /api/rooms/:id/respond — 招待に返事をする（{ accept: boolean }）。招待された人だけ。 */
export async function respondToInvite(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as { accept?: unknown }
	if (typeof body.accept !== 'boolean') return fail(400, 'bad_request', '返事の内容が正しくありません')
	const me = who.userId
	const accept = body.accept
	return mutateRoom(env, String(request.params.id ?? ''), (room) => {
		if (!room.invitedIds.includes(me)) return notFound() // 招待されていない人には、存在も知らせない
		const invited = room.invitedIds.filter((x) => x !== me)
		return accept
			? {
					update: lists([...room.memberIds, me], invited, room.declinedIds),
					message: { kind: 'memberJoined', senderId: me },
					res: Response.json({ ok: true, status: 'joined' }),
				}
			: {
					update: lists(room.memberIds, invited, [...room.declinedIds, me]),
					message: { kind: 'memberDeclined', senderId: me },
					res: Response.json({ ok: true, status: 'declined' }),
				}
	})
}

/** POST /api/rooms/:id/leave — グループから退出する。ホストと、個人のルームは、できない。 */
export async function leaveRoom(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const me = who.userId
	return mutateRoom(env, String(request.params.id ?? ''), (room) => {
		if (!room.memberIds.includes(me)) return notFound()
		if (room.type !== 'group') return fail(409, 'not_group', '個人のルームからは、退出できません')
		if (room.hostId === me) return fail(409, 'host_cannot_leave', 'ホストは退出できません。ルームを削除してください')
		return {
			update: lists(
				room.memberIds.filter((x) => x !== me),
				room.invitedIds,
				room.declinedIds
			),
			message: { kind: 'memberLeft', senderId: me },
			res: Response.json({ ok: true }),
		}
	})
}

// ---------------------------------------------------------------------------------------
// チャット・ボード・画像（参加している人だけ）
// ---------------------------------------------------------------------------------------

const recent = new Map<string, number[]>() // 送信頻度の簡易な制限（Workerのインスタンスごと。完全ではない）
const recentUploads = new Map<string, number[]>()

/** 参加している人だけを通す。招待中・辞退・無関係の人には、ルームの存在も知らせない。 */
async function getMemberRoom(env: FsEnv, roomId: string, userId: string) {
	if (!ID_PATTERN.test(roomId)) return null
	const doc = await fsGet(env, `teach_rooms/${roomId}`)
	if (!doc || !strs(doc.data.memberIds).includes(userId)) return null
	return doc
}

function throttle(map: Map<string, number[]>, key: string, max: number, windowMs: number): boolean {
	const nowMs = Date.now()
	const times = (map.get(key) ?? []).filter((t) => nowMs - t < windowMs)
	if (times.length >= max) return true
	times.push(nowMs)
	map.set(key, times)
	return false
}

/** POST /api/rooms/:id/messages — チャットを送る（参加している人だけ）。 */
export async function sendRoomMessage(request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const roomId = String(request.params.id ?? '')
	const body = (await request.json().catch(() => ({}))) as { text?: unknown }
	const text = typeof body.text === 'string' ? body.text.trim() : ''
	if (!text) return fail(400, 'empty', 'メッセージを入力してください')
	if (text.length > LIMITS.chatMessageMaxChars) return fail(400, 'too_long', `メッセージは${LIMITS.chatMessageMaxChars}文字までです`)
	if (throttle(recent, who.userId, LIMITS.chatRateLimit.max, LIMITS.chatRateLimit.windowSeconds * 1000))
		return fail(429, 'rate_limited', '送信が多すぎます。少し待ってから、もう一度お試しください')

	if (!(await getMemberRoom(env, roomId, who.userId))) return notFound()
	const now = new Date()
	await fsBatch(env, [
		{
			type: 'set',
			path: `teach_rooms/${roomId}`,
			data: { lastMessageAt: now, lastMessageBy: who.userId, lastActivityAt: now, updatedAt: now },
		},
		{
			type: 'create',
			path: `teach_rooms/${roomId}/messages/${crypto.randomUUID()}`,
			data: { type: 'message', senderId: who.userId, text, kind: null, createdAt: now },
		},
	])
	return Response.json({ ok: true })
}

/** POST /api/rooms/:id/board-token — ボードへの接続用トークン（参加している人だけ。書き込み可）。 */
export async function issueRoomBoardToken(request: IRequest, env: BoardEnv, who: { userId: string }): Promise<Response> {
	const roomId = String(request.params.id ?? '')
	// 参加者は、書き込み可。参加していない管理者（「閲覧」のとき）は、読み取り専用
	let readonly = false
	if (!(await getMemberRoom(env, roomId, who.userId))) {
		const exists = ID_PATTERN.test(roomId) && !!(await fsGet(env, `teach_rooms/${roomId}`))
		if (!exists || !(await isAdminUser(env, who.userId))) return notFound()
		readonly = true
	}
	const exp = Math.floor(Date.now() / 1000) + BOARD_TOKEN_SECONDS
	const token = await signBoardToken({ roomId, userId: who.userId, readonly, exp }, env.BOARD_TOKEN_SECRET)
	return Response.json({ token, readonly, expiresIn: BOARD_TOKEN_SECONDS })
}

/**
 * POST /api/rooms/:id/images — ボードに追加する画像をアップロードする（参加している人だけ。枚数の上限はなし）。
 * 削除用URLは、メンバーが読めない場所（teach_rooms/{id}/images）に記録する。
 */
export async function uploadRoomImage(request: IRequest, env: ImgEnv, who: { userId: string }): Promise<Response> {
	const roomId = String(request.params.id ?? '')
	if (!(await getMemberRoom(env, roomId, who.userId))) return notFound()
	// 上限は設けないが、短時間に大量に送られないようにする
	if (throttle(recentUploads, who.userId, 20, 60_000))
		return fail(429, 'rate_limited', '画像の追加が多すぎます。少し待ってから、もう一度お試しください')

	const file = await readImageFile(request)
	if (file instanceof Response) return file
	const up = await imgbbUpload(env, file)
	if (up instanceof Response) return up

	await fsBatch(env, [
		{
			type: 'create',
			path: `teach_rooms/${roomId}/images/${crypto.randomUUID()}`,
			data: { url: up.url, deleteUrl: up.deleteUrl, addedBy: who.userId, addedAt: new Date() },
		},
	])
	return Response.json({ url: up.url })
}

// ---------------------------------------------------------------------------------------
// 削除（グループのホストだけ）
// ---------------------------------------------------------------------------------------

/** サブコレクションの文書を、まとめて処理する（1回400件、最大10回） */
async function drain(env: FsEnv, roomId: string, collectionId: string, toOps: (id: string, data: FsData) => FsOp[]): Promise<void> {
	for (let i = 0; i < 10; i++) {
		const rows = await fsQuery(env, collectionId, [], 400, `teach_rooms/${roomId}`)
		if (rows.length === 0) return
		for (let j = 0; j < rows.length; j += 200) {
			const chunk = rows.slice(j, j + 200)
			await fsBatch(env, chunk.flatMap((r) => toOps(r.id, r.data)))
		}
	}
}

/** POST /api/rooms/:id/delete — グループを削除する（ホストだけ）。個人のルームは、削除できない。 */
export async function deleteRoom(request: IRequest, env: BoardEnv, who: { userId: string }): Promise<Response> {
	const roomId = String(request.params.id ?? '')
	if (!ID_PATTERN.test(roomId)) return notFound()
	const doc = await fsGet(env, `teach_rooms/${roomId}`)
	if (!doc || !strs(doc.data.memberIds).includes(who.userId)) return notFound()
	const room = readRoom(doc.data)
	if (room.type !== 'group') return fail(409, 'not_group', '個人のルームは、削除できません')
	if (room.hostId !== who.userId) return fail(403, 'forbidden', '削除できるのは、ホストだけです')

	await drain(env, roomId, 'messages', (id) => [{ type: 'delete', path: `teach_rooms/${roomId}/messages/${id}` }])
	// 画像の削除用URLは、あとで、保存先（ImgBB）から消すために、別の場所に移して残す
	const now = new Date()
	await drain(env, roomId, 'images', (id, data) => [
		{ type: 'create', path: `teach_orphaned_images/${id}`, data: { ...data, roomId, orphanedAt: now } },
		{ type: 'delete', path: `teach_rooms/${roomId}/images/${id}` },
	])
	await fsBatch(env, [{ type: 'delete', path: `teach_rooms/${roomId}` }])
	try {
		await deleteBoardData(env, roomId) // ボードのデータも消す（失敗しても、ルームの削除は、済んでいる）
	} catch (e) {
		console.error('deleteBoardData failed', e)
	}
	return Response.json({ ok: true })
}
