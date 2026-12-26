import { AutoRouter, error, type IRequest } from 'itty-router'
import { verifyFirebaseIdToken } from './firebaseAuth'
import { boardConnect, issueBoardToken } from './board'
import { callAction, iceServers } from './calls'
import { groupCallAction } from './groupCalls'
import { adminCleanup, runDailyCleanup } from './cron'
import { listFeedback, submitFeedback } from './feedback'
import { uploadImage, uploadSessionImage } from './images'
import { sendMessage } from './messages'
import { getGuestPref, setGuestPref } from './guestPref'
import {
	cleanupGuestData,
	guestBoardImage,
	guestBoardToken,
	guestCreateRequest,
	guestRequestStatus,
	guestTutors,
	guestUploadImage,
	listGuestRequestsForMe,
	respondGuestRequest,
	tutorBoardImage,
	tutorBoardToken,
} from './guestRequests'
import { deleteNotice, listNoticeSeen, listNotices, listSentNotices, markNoticesSeen, sendNotice } from './notices'
import { pushConfig } from './push'
import { createBoard, deleteBoard, getMemoForAdmin, getOwnMemo, deleteBoardMessage, issueBoardsToken, renameBoard, sendBoardMessage, uploadBoardImage } from './boards'
import { createRoom, deleteRoom, issueRoomBoardToken, leaveRoom, respondToInvite, sendRoomMessage, uploadRoomImage } from './rooms'
import { createSession } from './sessions'
import { sessionAction } from './transitions'

// ボードのDurable Object（クラスは、ここから公開する必要がある）
export { TldrawDurableObject } from './TldrawDurableObject'

export interface Env {
	FIREBASE_PROJECT_ID: string
	/** サービスアカウントの鍵（JSON）。Secretとして登録する */
	FIREBASE_SERVICE_ACCOUNT: string
	/** ImgBBのAPIキー。Secretとして登録する */
	IMGBB_API_KEY: string
	/** ボード接続用トークンの署名鍵。Secretとして登録する */
	BOARD_TOKEN_SECRET: string
	/** ボード1つ（＝セッション1つ）につき、Durable Objectを1つ使う。wrangler.toml の bindings で登録している */
	TLDRAW_DURABLE_OBJECT: DurableObjectNamespace
	ALLOWED_ORIGINS: string
	/** OneSignalのApp ID（M6）。Secretとして登録する。未登録なら、通知は送らない */
	ONESIGNAL_APP_ID?: string
	/** OneSignalのREST APIキー（M6）。Secretとして登録する */
	ONESIGNAL_REST_API_KEY?: string
}

const LOGIN_DOMAIN = 'appsforschool.com'

export type Authenticated = { uid: string; userId: string }

/** Authorization: Bearer <FirebaseのIDトークン> を検証し、ユーザーIDを返す。失敗したら null。 */
export async function authenticate(request: Request, env: Env): Promise<Authenticated | null> {
	const m = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')
	if (!m) return null
	const payload = await verifyFirebaseIdToken(m[1], env.FIREBASE_PROJECT_ID)
	if (!payload?.email) return null
	const [local, domain] = payload.email.split('@')
	if (domain !== LOGIN_DOMAIN || !local) return null
	// userId は users_random のドキュメントIDと同じ。クライアントが送ってきたIDは信用せず、検証済みのトークンから決める。
	return { uid: payload.sub, userId: local }
}

type AuthedHandler = (request: IRequest, env: Env, who: Authenticated, ctx: ExecutionContext) => Promise<Response>

/** ログインを検証してから、処理を呼ぶ。検証に失敗したら 401 を返す。 */
const authed =
	(handler: AuthedHandler) =>
	async (request: IRequest, env: Env, ctx: ExecutionContext): Promise<Response> => {
		const who = await authenticate(request, env)
		if (!who) return error(401, { error: 'unauthorized', message: 'ログインが必要です' })
		return handler(request, env, who, ctx)
	}

const router = AutoRouter<IRequest, [env: Env, ctx: ExecutionContext]>({
	catch: (e) => {
		console.error(e)
		return error(500, 'Internal error')
	},
})
	// ---- ログイン不要（未ログインの人からの依頼）。1日の上限は、guestRequests.ts の中で見る ----
	.post('/api/guest/tutors', (request, env, ctx) => guestTutors(request, env, null, ctx))
	.post('/api/guest/images', guestUploadImage)
	.post('/api/guest/requests', guestCreateRequest)
	.post('/api/guest/requests/status', guestRequestStatus)
	.post('/api/guest/board-token', guestBoardToken)
	.post('/api/guest/board-images', guestBoardImage)
	.post('/api/guest-requests/:id/board-token', authed(tutorBoardToken))
	.post('/api/guest-requests/:id/images', authed(tutorBoardImage))
	.post('/api/guest-requests', authed(listGuestRequestsForMe))
	.post('/api/guest-requests/:id/respond', authed(respondGuestRequest))
	.post('/api/images', authed(uploadImage))
	.post('/api/admin/cleanup', authed(adminCleanup))
	.post('/api/admin/feedback', authed(listFeedback))
	.post('/api/admin/notices', authed(listSentNotices))
	.post('/api/admin/notices/seen', authed(listNoticeSeen))
	.post('/api/admin/notices/send', authed(sendNotice))
	.post('/api/admin/notices/:id/delete', authed(deleteNotice))
	.post('/api/notices', authed(listNotices))
	.post('/api/notices/seen', authed(markNoticesSeen))
	.post('/api/feedback', authed(submitFeedback))
	.post('/api/guest-pref', authed(getGuestPref))
	.post('/api/guest-pref/set', authed(setGuestPref))
	.post('/api/memo', authed(getOwnMemo))
	.post('/api/admin/memo', authed(getMemoForAdmin))
	.post('/api/boards', authed(createBoard))
	.post('/api/boards/:id/rename', authed(renameBoard))
	.post('/api/boards/:id/messages', authed(sendBoardMessage))
	.post('/api/boards/:id/messages/:messageId/delete', authed(deleteBoardMessage))
	.post('/api/boards/:id/images', authed(uploadBoardImage))
	.post('/api/boards/:id/board-token', authed(issueBoardsToken))
	.post('/api/boards/:id/delete', authed(deleteBoard))
	.post('/api/rooms', authed(createRoom))
	.post('/api/rooms/:id/respond', authed(respondToInvite))
	.post('/api/rooms/:id/leave', authed(leaveRoom))
	.post('/api/rooms/:id/messages', authed(sendRoomMessage))
	.post('/api/rooms/:id/images', authed(uploadRoomImage))
	.post('/api/rooms/:id/board-token', authed(issueRoomBoardToken))
	.post('/api/rooms/:id/delete', authed(deleteRoom))
	.post('/api/sessions', authed(createSession))
	.post('/api/sessions/:id/messages', authed(sendMessage))
	.post('/api/sessions/:id/images', authed(uploadSessionImage))
	.post('/api/sessions/:id/board-token', authed(issueBoardToken))
	.post('/api/ice-servers', authed(iceServers))
	.post('/api/push-config', authed(pushConfig))
	.post('/api/sessions/:id/call/:action', authed(callAction))
	.post('/api/rooms/:id/call/:action', authed(groupCallAction))
	// ボードの接続は、Firebaseのログインではなく、上のトークンで認証する（WebSocketはヘッダーを付けられないため）
	.get('/api/board/:id/connect', boardConnect)
	.post('/api/sessions/:id/:action', authed(sessionAction))
	.all('*', () => error(404, 'Not found'))

// ---- CORS（画面とWorkerが別のオリジンのため必要） ----
function corsHeaders(request: Request, env: Env): Record<string, string> {
	const origin = request.headers.get('Origin')
	const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim())
	if (!origin || !allowed.includes(origin)) return {}
	return {
		'Access-Control-Allow-Origin': origin,
		'Access-Control-Allow-Headers': 'Authorization, Content-Type',
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
		'Access-Control-Max-Age': '86400',
		Vary: 'Origin',
	}
}

export default {
	// 毎日1回、Cron Triggers（wrangler.toml の [triggers]）から呼ばれる。自動拒否・自動終了・削除・整理（worker/cron.ts）
	async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		// 2回目（18:30）は、未ログインの依頼まわりの掃除。1回目（18:00）は、これまでの自動処理。
		// （外部通信の上限が、実行ごとに別になるよう、2つに分けている）
		if (controller.cron === '30 18 * * *') ctx.waitUntil(cleanupGuestData(env).then(() => undefined))
		else ctx.waitUntil(runDailyCleanup(env).then(() => undefined))
	},

	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: corsHeaders(request, env) })
		}
		const res = await router.fetch(request, env, ctx)
		if (res.status === 101) return res // WebSocketの接続（ボード）は、そのまま返す
		const headers = new Headers(res.headers)
		for (const [k, v] of Object.entries(corsHeaders(request, env))) headers.set(k, v)
		return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
	},
}
