import type { IRequest } from 'itty-router'
import { LIMITS } from '../shared/limits'
import type { GuestActiveForTutor, GuestRequestForTutor, GuestRequestStatus, GuestRequestView, GuestTutor } from '../shared/types'
import { type BoardEnv, deleteBoardData, ensureBoard } from './board'
import { signBoardToken } from './boardToken'
import type { FsData, FsDoc, FsEnv } from './firestore'
import { fsBatch, fsGet, fsQuery } from './firestore'
import { fail } from './http'
import { checkImageFile, imgbbUpload, readImageFile, type ImgEnv } from './images'

// ★ 未ログインの人からの依頼（ログインしていない人が、「受け付ける」と答えた人に、依頼を送る）。
//   teach_guest_requests/{id}  … 依頼本体。{ tutorId, guestName, text, comment, imageUrls, status, keyHash, createdAt, expiresAt, ... }
//   teach_guest_limits/{日付}・{日付}-{IPの印}  … 1日の上限の、カウンター
//   どちらも、Workerだけが扱う（Firestoreのルールの変更は、不要）。
//   依頼を送った人は、送信時に渡される「合言葉（key）」を持っていて、それで、自分の依頼の状況だけを見られる（Worker側には、合言葉の「ハッシュ」だけを保存する）。
//   荒らし対策は、「1日の上限」だけ（全体＋同じIPアドレス）。ボット判定（Turnstileなど）は、使わない。

type GuestEnv = ImgEnv & BoardEnv

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : '')
const UUID = /^[0-9a-f-]{36}$/

/** 同じIPアドレスを見分けるための印（生のIPは、保存しない）。 */
async function ipMark(request: Request, env: GuestEnv): Promise<string> {
	const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
	return (await sha256(`${ip}|${env.BOARD_TOKEN_SECRET}`)).slice(0, 16)
}

/** 日本時間の「今日」（上限のリセットは、日本時間の0時） */
const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)

// ---------------- 1日の上限 ----------------
type Field = 'requests' | 'images'
const MAX = {
	global: { requests: LIMITS.guestDailyRequestsGlobal, images: LIMITS.guestDailyImagesGlobal },
	ip: { requests: LIMITS.guestDailyRequestsPerIp, images: LIMITS.guestDailyImagesPerIp },
}

async function counts(env: FsEnv, ip: string) {
	const [g, i] = await Promise.all([fsGet(env, `teach_guest_limits/${today()}`), fsGet(env, `teach_guest_limits/${today()}-${ip}`)])
	const n = (d: typeof g, f: Field) => (typeof d?.data[f] === 'number' ? (d.data[f] as number) : 0)
	return {
		globalLeft: (f: Field) => Math.max(0, MAX.global[f] - n(g, f)),
		ipLeft: (f: Field) => Math.max(0, MAX.ip[f] - n(i, f)),
	}
}

/** カウンターを、1つ増やす。（同時に書かれたときは、数回やり直す。上限の判定は、数件のずれを許す） */
async function bump(env: FsEnv, path: string, field: Field, by = 1): Promise<void> {
	for (let attempt = 0; attempt < 4; attempt++) {
		const doc = await fsGet(env, path)
		const cur = typeof doc?.data[field] === 'number' ? (doc.data[field] as number) : 0
		try {
			await fsBatch(env, [
				doc
					? { type: 'set', path, data: { [field]: cur + by }, ifUpdateTime: doc.updateTime }
					: { type: 'create', path, data: { [field]: by, createdAt: new Date() } },
			])
			return
		} catch {
			// 同時に書かれた → もう一度
		}
	}
}
const bumpBoth = (env: FsEnv, ip: string, field: Field, by = 1) =>
	Promise.all([bump(env, `teach_guest_limits/${today()}`, field, by), bump(env, `teach_guest_limits/${today()}-${ip}`, field, by)])

// ---------------- 相手の一覧・残りの数（誰でも） ----------------
async function listTutors(env: FsEnv): Promise<GuestTutor[]> {
	const prefs = await fsQuery(env, 'teach_guest_prefs', [['accept', true]], 200)
	const users = await Promise.all(prefs.map((p) => fsGet(env, `users_random/${p.id}`)))
	const out: GuestTutor[] = []
	users.forEach((u, i) => {
		if (u) out.push({ id: prefs[i].id, name: str(u.data.name) || prefs[i].id })
	})
	return out.sort((a, b) => a.name.localeCompare(b.name, 'ja'))
}

/** POST /api/guest/tutors — 依頼の相手に選べる人の一覧（名前だけ）と、今日の、残りの数。ログイン不要。 */
export async function guestTutors(request: IRequest, env: GuestEnv, _who: unknown, ctx: ExecutionContext): Promise<Response> {
	// 一覧は、60秒だけ、使い回す（誰でも呼べるため、読み取りの回数を抑える）
	const cacheKey = new Request('https://t-each.invalid/guest-tutors')
	let tutors: GuestTutor[] | null = null
	try {
		const hit = await caches.default.match(cacheKey)
		if (hit) tutors = (await hit.json()) as GuestTutor[]
	} catch {
		// キャッシュが使えない環境では、そのまま読む
	}
	if (!tutors) {
		tutors = await listTutors(env)
		try {
			ctx.waitUntil(caches.default.put(cacheKey, new Response(JSON.stringify(tutors), { headers: { 'Cache-Control': 'max-age=60' } })))
		} catch {
			// 同上
		}
	}
	const c = await counts(env, await ipMark(request, env))
	return Response.json({
		tutors,
		requestsLeft: Math.min(c.globalLeft('requests'), c.ipLeft('requests')),
		globalFull: c.globalLeft('requests') === 0,
	})
}

// ---------------- 画像のアップロード（誰でも・上限つき） ----------------
/** POST /api/guest/images — 依頼に付ける画像をアップロードする（ログイン不要。1日の上限つき）。 */
export async function guestUploadImage(request: IRequest, env: GuestEnv): Promise<Response> {
	const file = await readImageFile(request)
	if (file instanceof Response) return file
	const ip = await ipMark(request, env)
	const c = await counts(env, ip)
	if (c.globalLeft('images') === 0) return fail(429, 'daily_full', '本日の画像の受付は、終了しました。明日、あらためてお試しください')
	if (c.ipLeft('images') === 0) return fail(429, 'daily_ip_limit', 'この端末から、1日にアップロードできる画像の数に達しました')

	const up = await imgbbUpload(env, file)
	if (up instanceof Response) return up
	const uploadId = crypto.randomUUID()
	await fsBatch(env, [
		{
			type: 'create',
			path: `teach_uploads/${uploadId}`,
			data: { uploaderId: `guest:${ip}`, url: up.url, deleteUrl: up.deleteUrl, bytes: file.size, createdAt: new Date(), sessionId: null },
		},
	])
	await bumpBoth(env, ip, 'images')
	return Response.json({ uploadId, url: up.url })
}

// ---------------- 依頼を送る（誰でも・上限つき） ----------------
/** POST /api/guest/requests — 依頼を送る。{ tutorId, name?, text, comment?, uploadIds? }。成功すると、状況を見るための id と key を返す。 */
export async function guestCreateRequest(request: IRequest, env: GuestEnv): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
	const tutorId = str(body.tutorId).trim()
	const guestName = str(body.name).trim() || 'ゲスト'
	const text = str(body.text).trim()
	const comment = str(body.comment).trim()
	const uploadIds = Array.isArray(body.uploadIds) ? body.uploadIds.filter((x): x is string => typeof x === 'string') : []

	if (!tutorId) return fail(400, 'invalid_tutor', '依頼する相手を選んでください')
	if (guestName.length > LIMITS.guestNameMaxChars) return fail(400, 'name_too_long', `呼び名は${LIMITS.guestNameMaxChars}文字までです`)
	if (text.length > LIMITS.sourceTextMaxChars) return fail(400, 'text_too_long', `問題文は${LIMITS.sourceTextMaxChars}文字までです`)
	if (comment.length > LIMITS.commentMaxChars) return fail(400, 'comment_too_long', `コメントは${LIMITS.commentMaxChars}文字までです`)
	if (uploadIds.length > LIMITS.maxImagesPerRequest) return fail(400, 'too_many_images', `画像は${LIMITS.maxImagesPerRequest}枚までです`)
	if (new Set(uploadIds).size !== uploadIds.length || !uploadIds.every((u) => UUID.test(u))) return fail(400, 'invalid_upload', '画像の指定が正しくありません')
	if (!text && uploadIds.length === 0) return fail(400, 'empty', '問題文か画像のどちらかが必要です')

	// 1日の上限（全体・同じIPアドレス）
	const ip = await ipMark(request, env)
	const c = await counts(env, ip)
	if (c.globalLeft('requests') === 0) return fail(429, 'daily_full', '本日の依頼の受付は、終了しました。明日、あらためてお試しください')
	if (c.ipLeft('requests') === 0) return fail(429, 'daily_ip_limit', `この端末から、1日に送れる依頼は${LIMITS.guestDailyRequestsPerIp}件までです`)

	// 相手が、「受け付ける」と答えているか（名前の一覧と同じ条件を、送るときにも確認する）
	const [pref, tutor] = await Promise.all([fsGet(env, `teach_guest_prefs/${tutorId}`), fsGet(env, `users_random/${tutorId}`)])
	if (!tutor || pref?.data.accept !== true) return fail(409, 'tutor_unavailable', 'この人は、いま、未ログインの人からの依頼を受け付けていません')

	// 相手に、未対応の依頼が溜まりすぎていないか
	const pending = await fsQuery(env, 'teach_guest_requests', [['tutorId', tutorId], ['status', 'requested']], 50)
	const live = pending.filter((p) => p.data.expiresAt instanceof Date && p.data.expiresAt.getTime() > Date.now())
	if (live.length >= LIMITS.maxPendingGuestRequestsPerTutor) return fail(429, 'tutor_busy', 'この人は、いま、依頼が混み合っています。しばらくしてから、お試しください')

	// アップロードした画像が、この端末のもので、まだ使われていないか
	const uploads = await Promise.all(uploadIds.map((id) => fsGet(env, `teach_uploads/${id}`)))
	for (const u of uploads) {
		if (!u || u.data.uploaderId !== `guest:${ip}` || u.data.sessionId != null) return fail(400, 'invalid_upload', 'アップロードした画像を確認できませんでした。もう一度お試しください')
	}
	const ups = uploads as NonNullable<(typeof uploads)[number]>[]

	const id = crypto.randomUUID()
	const key = hex(crypto.getRandomValues(new Uint8Array(24)).buffer as ArrayBuffer)
	const now = new Date()
	const data: FsData = {
		tutorId,
		guestName,
		text,
		comment,
		imageUrls: ups.map((u) => String(u.data.url)),
		status: 'requested' satisfies GuestRequestStatus,
		keyHash: await sha256(key),
		ipMark: ip,
		createdAt: now,
		expiresAt: new Date(now.getTime() + LIMITS.guestRequestTtlHours * 3600_000),
		respondedAt: null,
		boardId: null,
	}
	try {
		await fsBatch(env, [
			{ type: 'create', path: `teach_guest_requests/${id}`, data },
			...ups.map((u, i) => ({ type: 'set' as const, path: `teach_uploads/${uploadIds[i]}`, data: { sessionId: `guest:${id}` }, ifUpdateTime: u.updateTime })),
		])
	} catch (e) {
		console.error(e)
		return fail(409, 'conflict', '依頼を送れませんでした。もう一度お試しください')
	}
	await bumpBoth(env, ip, 'requests')
	return Response.json({ id, key }, { status: 201 })
}

// ---------------- 状況を見る（合言葉を持つ人だけ） ----------------
// ---------------- ボード（承諾されたあと） ----------------
// ボードの部屋のIDは、依頼のIDと同じ。ゲスト（合言葉）と、受け取った人（ログイン）が、それぞれ、短命のトークンを受け取って、つなぐ。
// 使える期間は、承諾から72時間。ゲストのボードには、チャットも通話もない。画像は、1ボードにつき15枚まで（依頼に付けた分を含む）。
const BOARD_TOKEN_SECONDS = 300

const boardExpiry = (d: FsData): Date | null =>
	d.status === 'approved' && d.respondedAt instanceof Date && typeof d.boardId === 'string'
		? new Date(d.respondedAt.getTime() + LIMITS.guestBoardTtlHours * 3600_000)
		: null
const isBoardOpen = (d: FsData) => {
	const e = boardExpiry(d)
	return !!e && e.getTime() > Date.now()
}

/** 合言葉が合う依頼だけを返す（合わなければ null） */
async function findByKey(env: FsEnv, id: unknown, key: unknown): Promise<FsDoc | null> {
	if (typeof id !== 'string' || !UUID.test(id) || typeof key !== 'string' || !key) return null
	const doc = await fsGet(env, `teach_guest_requests/${id}`)
	return doc && doc.data.keyHash === (await sha256(key)) ? doc : null
}

const closed = () => fail(410, 'board_closed', 'このボードは、使える期間が終わりました')

/** ボードに、問題文と画像を、初期配置する（一度だけ。何度呼んでも、同じ結果）。承諾の処理と、トークン発行のとき（補修）に呼ぶ。 */
async function ensureGuestBoard(env: BoardEnv, id: string, d: FsData): Promise<void> {
	await ensureBoard(env, id, {
		source: { text: str(d.text), comment: str(d.comment), imageUrls: Array.isArray(d.imageUrls) ? d.imageUrls.filter((x): x is string => typeof x === 'string') : [] },
	})
}

async function boardTokenFor(env: GuestEnv, doc: FsDoc, userId: string): Promise<Response> {
	try {
		await ensureGuestBoard(env, doc.id, doc.data)
	} catch (e) {
		console.error('ensureGuestBoard failed', e) // 失敗しても、ボードにはつなげる（次の接続で、やり直す）
	}
	const exp = Math.floor(Date.now() / 1000) + BOARD_TOKEN_SECONDS
	const token = await signBoardToken({ roomId: doc.id, userId, readonly: false, exp }, env.BOARD_TOKEN_SECRET)
	return Response.json({ token, readonly: false, expiresIn: BOARD_TOKEN_SECONDS })
}

/** ボードに画像を追加する（依頼に付けた分を含めて、15枚まで）。削除用URLは、見る人が読めない場所に残す。 */
async function addBoardImage(env: ImgEnv, doc: FsDoc, file: File, addedBy: string): Promise<Response> {
	const initial = Array.isArray(doc.data.imageUrls) ? doc.data.imageUrls.length : 0
	const added = typeof doc.data.boardImages === 'number' ? doc.data.boardImages : 0
	if (initial + added >= LIMITS.maxImagesPerSession) return fail(409, 'image_limit', `画像は、1つのボードにつき${LIMITS.maxImagesPerSession}枚までです`)
	const up = await imgbbUpload(env, file)
	if (up instanceof Response) return up
	const record = { type: 'create' as const, path: `teach_guest_requests/${doc.id}/images/${crypto.randomUUID()}`, data: { url: up.url, deleteUrl: up.deleteUrl, addedBy, addedAt: new Date() } }
	try {
		await fsBatch(env, [{ type: 'set', path: `teach_guest_requests/${doc.id}`, data: { boardImages: added + 1 }, ifUpdateTime: doc.updateTime }, record])
	} catch {
		await fsBatch(env, [record]).catch(() => {}) // 同時に更新された → 数え漏れは許し、記録だけ残す
	}
	return Response.json({ url: up.url })
}

/** POST /api/guest/board-token — { id, key }。未ログインの人が、ボードにつなぐためのトークン。 */
export async function guestBoardToken(request: IRequest, env: GuestEnv): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as { id?: unknown; key?: unknown }
	const doc = await findByKey(env, body.id, body.key)
	if (!doc) return fail(404, 'not_found', '依頼が見つかりません')
	if (!isBoardOpen(doc.data)) return closed()
	return boardTokenFor(env, doc, `guest-${doc.id.slice(0, 8)}`)
}

/** POST /api/guest/board-images — フォーム（id・key・file）。未ログインの人が、ボードに画像を追加する。 */
export async function guestBoardImage(request: IRequest, env: GuestEnv): Promise<Response> {
	let form: FormData
	try {
		form = await request.formData()
	} catch {
		return fail(400, 'invalid_form', 'リクエストの形式が正しくありません')
	}
	const doc = await findByKey(env, form.get('id'), form.get('key'))
	if (!doc) return fail(404, 'not_found', '依頼が見つかりません')
	if (!isBoardOpen(doc.data)) return closed()
	const file = checkImageFile(form.get('file'))
	if (file instanceof Response) return file
	return addBoardImage(env, doc, file, `guest-${doc.id.slice(0, 8)}`)
}

/** 自分（相手）の、期限内のボードの依頼だけを返す */
async function ownOpenBoard(env: FsEnv, request: IRequest, userId: string): Promise<FsDoc | null> {
	const id = String(request.params.id ?? '')
	if (!UUID.test(id)) return null
	const doc = await fsGet(env, `teach_guest_requests/${id}`)
	return doc && doc.data.tutorId === userId ? doc : null
}

/** POST /api/guest-requests/:id/board-token — 受け取った人が、ボードにつなぐためのトークン。 */
export async function tutorBoardToken(request: IRequest, env: GuestEnv, who: { userId: string }): Promise<Response> {
	const doc = await ownOpenBoard(env, request, who.userId)
	if (!doc) return fail(404, 'not_found', '依頼が見つかりません')
	if (!isBoardOpen(doc.data)) return closed()
	return boardTokenFor(env, doc, who.userId)
}

/** POST /api/guest-requests/:id/images — 受け取った人が、ボードに画像を追加する。 */
export async function tutorBoardImage(request: IRequest, env: GuestEnv, who: { userId: string }): Promise<Response> {
	const doc = await ownOpenBoard(env, request, who.userId)
	if (!doc) return fail(404, 'not_found', '依頼が見つかりません')
	if (!isBoardOpen(doc.data)) return closed()
	const file = await readImageFile(request)
	if (file instanceof Response) return file
	return addBoardImage(env, doc, file, who.userId)
}

const effectiveStatus = (d: FsData): GuestRequestStatus => {
	const s = d.status as GuestRequestStatus
	return s === 'requested' && d.expiresAt instanceof Date && d.expiresAt.getTime() <= Date.now() ? 'expired' : s
}

/** POST /api/guest/requests/status — { id, key }。自分の依頼の状況を返す。 */
export async function guestRequestStatus(request: IRequest, env: GuestEnv): Promise<Response> {
	const body = (await request.json().catch(() => ({}))) as { id?: unknown; key?: unknown }
	const id = str(body.id)
	const key = str(body.key)
	if (!UUID.test(id) || !key) return fail(404, 'not_found', '依頼が見つかりません')
	const doc = await fsGet(env, `teach_guest_requests/${id}`)
	if (!doc || doc.data.keyHash !== (await sha256(key))) return fail(404, 'not_found', '依頼が見つかりません')
	const tutor = await fsGet(env, `users_random/${str(doc.data.tutorId)}`)
	return Response.json({
		status: effectiveStatus(doc.data),
		tutorName: str(tutor?.data.name) || '相手',
		guestName: str(doc.data.guestName) || 'ゲスト',
		summary: str(doc.data.text).trim().replace(/\s+/g, ' ').slice(0, 30) || '（画像のみ）',
		createdAt: iso(doc.data.createdAt),
		expiresAt: iso(doc.data.expiresAt),
		boardOpen: isBoardOpen(doc.data),
		boardExpiresAt: boardExpiry(doc.data)?.toISOString() ?? null,
	} satisfies GuestRequestView)
}

// ---------------- 受け取る人（ログイン済み） ----------------
/** POST /api/guest-requests — 自分に届いている、未対応の、外部（未ログイン）からの依頼。 */
export async function listGuestRequestsForMe(_request: IRequest, env: FsEnv, who: { userId: string }): Promise<Response> {
	const rows = await fsQuery(env, 'teach_guest_requests', [['tutorId', who.userId], ['status', 'requested']], 50)
	const items: GuestRequestForTutor[] = rows
		.filter((r) => effectiveStatus(r.data) === 'requested')
		.map((r) => ({
			id: r.id,
			guestName: str(r.data.guestName) || 'ゲスト',
			text: str(r.data.text),
			comment: str(r.data.comment),
			imageUrls: Array.isArray(r.data.imageUrls) ? r.data.imageUrls.filter((x): x is string => typeof x === 'string') : [],
			createdAt: iso(r.data.createdAt),
		}))
		.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
	// 承諾した、期限内のボード
	const approved = await fsQuery(env, 'teach_guest_requests', [['tutorId', who.userId], ['status', 'approved']], 50)
	const active: GuestActiveForTutor[] = approved
		.filter((r) => isBoardOpen(r.data))
		.map((r) => ({ id: r.id, guestName: str(r.data.guestName) || 'ゲスト', boardExpiresAt: boardExpiry(r.data)!.toISOString() }))
	return Response.json({ items, active })
}

/** POST /api/guest-requests/:id/respond — { accept: boolean }。承諾か、断る。承諾すると、ボードのIDを決める（ゲストのボードは、次の段階で使う）。 */
export async function respondGuestRequest(request: IRequest, env: GuestEnv, who: { userId: string }): Promise<Response> {
	const id = String(request.params.id ?? '')
	const body = (await request.json().catch(() => ({}))) as { accept?: unknown }
	if (!UUID.test(id) || typeof body.accept !== 'boolean') return fail(400, 'bad_request', '指定が正しくありません')
	const doc = await fsGet(env, `teach_guest_requests/${id}`)
	if (!doc || doc.data.tutorId !== who.userId) return fail(404, 'not_found', '依頼が見つかりません')
	if (effectiveStatus(doc.data) !== 'requested') return fail(409, 'not_pending', 'この依頼は、すでに対応済みか、期限が切れています')
	const now = new Date()
	await fsBatch(env, [
		{
			type: 'set',
			path: `teach_guest_requests/${id}`,
			data: body.accept ? { status: 'approved', respondedAt: now, boardId: id } : { status: 'declined', respondedAt: now },
			ifUpdateTime: doc.updateTime, // 同時に、別の操作が入ったときは、失敗させる
		},
	])
	if (body.accept) {
		try {
			await ensureGuestBoard(env, id, doc.data) // 承諾の時点で、問題文と画像を、ボードに配置する
		} catch (e) {
			console.error('ensureGuestBoard failed', e) // 失敗しても、承諾は済んでいる。ボードを開くときに、やり直す
		}
	}
	return Response.json({ ok: true })
}

// ---------------- 自動の掃除（毎日、cronの2回目で実行） ----------------
//   ・1日ごとの上限のカウンター：3日より前のものを削除
//   ・未ログインの依頼：作成から10日たったものを削除（ボードのデータと、画像の記録の整理を含む。ImgBBの画像は、消さない）
//   無料プランは、1回の実行で使える外部通信が、50回まで。そのため、40回で止めて、残りを翌日に回す。

export async function cleanupGuestData(env: BoardEnv): Promise<{ limits: number; requests: number }> {
	let calls = 0
	const MAX_CALLS = 40
	let limitsDeleted = 0
	let requestsDeleted = 0

	const lim = await fsQuery(env, 'teach_guest_limits', [], 400)
	calls++
	const cutoff = new Date(Date.now() + 9 * 3600_000 - 3 * 86_400_000).toISOString().slice(0, 10)
	const oldLimits = lim.filter((r) => r.id.slice(0, 10) < cutoff)
	for (let i = 0; i < oldLimits.length && calls < MAX_CALLS; i += 200) {
		await fsBatch(env, oldLimits.slice(i, i + 200).map((r) => ({ type: 'delete' as const, path: `teach_guest_limits/${r.id}` })))
		calls++
		limitsDeleted += Math.min(200, oldLimits.length - i)
	}

	const reqs = await fsQuery(env, 'teach_guest_requests', [], 200)
	calls++
	const stale = reqs.filter((r) => r.data.createdAt instanceof Date && r.data.createdAt.getTime() < Date.now() - 10 * 86_400_000)
	for (const r of stale) {
		if (calls + 4 > MAX_CALLS) break
		const imgs = await fsQuery(env, 'images', [], 400, `teach_guest_requests/${r.id}`)
		calls++
		const now = new Date()
		for (let i = 0; i < imgs.length; i += 100) {
			await fsBatch(
				env,
				imgs.slice(i, i + 100).flatMap((m) => [
					{ type: 'create' as const, path: `teach_orphaned_images/${m.id}`, data: { ...m.data, boardId: r.id, orphanedAt: now } },
					{ type: 'delete' as const, path: `teach_guest_requests/${r.id}/images/${m.id}` },
				])
			)
			calls++
		}
		if (typeof r.data.boardId === 'string') {
			await deleteBoardData(env, r.data.boardId).catch((e) => console.error('deleteBoardData failed', e))
			calls++
		}
		await fsBatch(env, [{ type: 'delete', path: `teach_guest_requests/${r.id}` }])
		calls++
		requestsDeleted++
	}
	return { limits: limitsDeleted, requests: requestsDeleted }
}
