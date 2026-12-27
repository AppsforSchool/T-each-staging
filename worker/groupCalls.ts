import type { IRequest } from 'itty-router'
import { LIMITS } from '../shared/limits'
import { isBusyElsewhere } from './calls'
import type { FsEnv } from './firestore'
import { fsBatch, fsGet, fsQuery } from './firestore'
import { fail } from './http'
import { type GroupCall, liveParticipants, type Participant, readGroupCall } from './groupCallState'

// ★ グループ通話の、状態の変更は、すべてここ（Worker）を通す。
//   ・全員が、全員と、直接つなぐ（音声のみ）。接続情報（SDP・ICE候補）は、画面が teach_rooms/{roomId}/signals に直接書く（ここでは扱わない。通話が終わったあとの削除だけ行う）。
//   ・通話の状態は、ルームの文書の call に持つ。参加者の画面は、ルームの文書を購読して、参加者の増減を知る。
//   ・始め方は「参加したい人が入る形」：誰かが start すると、通話が始まる。ほかのメンバーは、好きなときに join で入り、leave で抜ける。全員が抜けると、通話が終わる。
//   ・参加者の画面は、30秒おきに ping を送る。90秒以上止まった参加者は、いなくなったものとして、次の操作のときに取り除く。

const ACTIONS = ['start', 'join', 'leave', 'ping', 'mute'] as const
type Action = (typeof ACTIONS)[number]

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** 通話が終わったあとに、使い終わった接続情報を消す（残っても、ルームの削除時に消える想定） */
async function cleanupSignals(env: FsEnv, roomId: string, callId: string): Promise<void> {
	try {
		const rows = await fsQuery(env, 'signals', [['groupCallId', callId]], 400, `teach_rooms/${roomId}`)
		for (let i = 0; i < rows.length; i += 200) {
			await fsBatch(env, rows.slice(i, i + 200).map((r) => ({ type: 'delete' as const, path: `teach_rooms/${roomId}/signals/${r.id}` })))
		}
	} catch (e) {
		console.error('cleanup group signals failed', e)
	}
}

/** POST /api/rooms/:id/call/:action（start・join・leave・ping） */
export async function groupCallAction(request: IRequest, env: FsEnv, who: { userId: string }, ctx: ExecutionContext): Promise<Response> {
	const roomId = String(request.params.id ?? '')
	const action = String(request.params.action ?? '') as Action
	if (!(ACTIONS as readonly string[]).includes(action)) return fail(404, 'unknown_action', '不明な操作です')
	if (!/^[0-9a-f-]{36}$/.test(roomId)) return fail(404, 'not_found', 'グループが見つかりません')
	// ミュートの状態（ping と mute で受け取る）。相手の画面に、ミュートの表示を出すために、通話の状態に持つ
	const body = (await request.json().catch(() => ({}))) as { muted?: unknown }
	const mutedReq = typeof body.muted === 'boolean' ? body.muted : null

	// ルームの文書は、チャットの既読などでも更新される。同時に更新が入って失敗したら、読み直して、数回やり直す
	for (let attempt = 0; attempt < 3; attempt++) {
		const doc = await fsGet(env, `teach_rooms/${roomId}`)
		const memberIds = strs(doc?.data.memberIds)
		if (!doc || !memberIds.includes(who.userId)) return fail(404, 'not_found', 'グループが見つかりません')
		if (doc.data.type !== 'group') return fail(400, 'not_group', '通話できるのは、グループだけです')

		const me = who.userId
		const now = new Date()
		const nowMs = now.getTime()
		const stored = readGroupCall(doc.data.call)
		const live = liveParticipants(stored, nowMs) // 生きている参加者だけ（取り除く対象を含まない）
		const alive = live.length > 0

		let next: GroupCall | null = null // null：変更なし
		let res: Response
		let endedCallId: string | null = null

		if (action === 'start' || action === 'join') {
			if (action === 'join' && !alive) return fail(409, 'no_call', '通話は、もう終わっています')
			// 話中：1対1の通話中・別のグループの通話中は、入れない（このグループの通話に、すでに入っている場合は、除く）
			if (await isBusyElsewhere(env, me, roomId, nowMs)) return fail(409, 'you_busy', '別の通話中です。先に、その通話を終えてください')
			const base: GroupCall = alive && stored ? stored : { id: crypto.randomUUID(), startedBy: me, startedAt: now, endedAt: null, participants: [] }
			const others = (alive ? live : []).filter((p) => p.userId !== me) // 自分の古い記録は、入れ替える（画面を開き直して、入り直した場合）
			if (others.length >= LIMITS.groupCallMaxParticipants) return fail(409, 'full', `満員です（最大${LIMITS.groupCallMaxParticipants}人）`)
			const joinId = crypto.randomUUID()
			const mine: Participant = { userId: me, joinId, joinedAt: now, lastPingAt: now, muted: false }
			next = { ...base, participants: [...others, mine] }
			res = Response.json({ ok: true, callId: base.id, joinId })
		} else if (action === 'leave') {
			if (!alive || !stored) return Response.json({ ok: true })
			const rest = live.filter((p) => p.userId !== me)
			if (rest.length === live.length) return Response.json({ ok: true })
			next = rest.length === 0 ? { ...stored, participants: [], endedAt: now } : { ...stored, participants: rest }
			if (rest.length === 0) endedCallId = stored.id
			res = Response.json({ ok: true })
		} else {
			// ping（生存の通知。ミュートの状態も、一緒に、確かめ直す）／ mute（ミュートの切り替え）
			if (!alive || !stored || !live.some((p) => p.userId === me)) return Response.json({ ok: true, inCall: false })
			const muted = mutedReq
			next = {
				...stored,
				participants: live.map((p) => (p.userId === me ? { ...p, lastPingAt: now, ...(muted !== null ? { muted } : {}) } : p)),
			}
			res = Response.json({ ok: true, inCall: true })
		}

		// 古い通話の記録（取り除かれた参加者・終わった通話）を、この書き込みで整える
		const update: Record<string, unknown> = { call: next }
		if (action === 'start' || action === 'join') update.lastActivityAt = now
		try {
			await fsBatch(env, [{ type: 'set', path: `teach_rooms/${roomId}`, data: update, ifUpdateTime: doc.updateTime }])
		} catch (e) {
			console.error('group call commit failed', attempt, e)
			continue // 読み直して、やり直す
		}
		// 前の通話が、放置されたまま、新しい通話に入れ替わった場合も、その接続情報を消す
		const replaced = action === 'start' && stored && !alive ? stored.id : null
		for (const id of [endedCallId, replaced]) if (id) ctx.waitUntil(cleanupSignals(env, roomId, id))
		return res
	}
	return fail(409, 'invalid_state', '通話の状態を更新できませんでした。もう一度お試しください')
}
