import { LIMITS } from '../shared/limits'
import type { GroupCallParticipant, GroupCallState } from '../shared/types'
import type { FsEnv } from './firestore'
import { fsQuery } from './firestore'

// グループ通話の状態を読む部品。calls.ts（1対1の話中の判定）と、groupCalls.ts（グループの操作）の、両方が使う。

export type GroupCall = GroupCallState<Date>
export type Participant = GroupCallParticipant<Date>

const isDate = (v: unknown): v is Date => v instanceof Date

export function readGroupCall(v: unknown): GroupCall | null {
	if (!v || typeof v !== 'object') return null
	const c = v as Record<string, unknown>
	if (typeof c.id !== 'string' || typeof c.startedBy !== 'string' || !isDate(c.startedAt) || !Array.isArray(c.participants)) return null
	const participants: Participant[] = []
	for (const p of c.participants) {
		const q = p as Record<string, unknown>
		if (q && typeof q.userId === 'string' && typeof q.joinId === 'string' && isDate(q.joinedAt) && isDate(q.lastPingAt)) {
			participants.push({ userId: q.userId, joinId: q.joinId, joinedAt: q.joinedAt, lastPingAt: q.lastPingAt, muted: q.muted === true })
		}
	}
	return { id: c.id, startedBy: c.startedBy, startedAt: c.startedAt, endedAt: isDate(c.endedAt) ? c.endedAt : null, participants }
}

/** いま通話している参加者（生存の通知が、途切れていない人）。終わった通話は、空。 */
export function liveParticipants(call: GroupCall | null, nowMs: number): Participant[] {
	if (!call || call.endedAt) return []
	return call.participants.filter((p) => nowMs - p.lastPingAt.getTime() < LIMITS.callStaleSeconds * 1000)
}

/** 指定した人が、（exceptRoomId 以外の）グループ通話に、参加中か。1対1の通話・別のグループの通話の「話中」の判定に使う。 */
export async function inLiveGroupCall(env: FsEnv, userId: string, exceptRoomId: string, nowMs: number): Promise<boolean> {
	const rows = await fsQuery(env, 'teach_rooms', [['memberIds', userId, 'ARRAY_CONTAINS']], 200)
	return rows.some((r) => r.id !== exceptRoomId && liveParticipants(readGroupCall(r.data.call), nowMs).some((p) => p.userId === userId))
}
