import type { Timestamp } from 'firebase/firestore'
import { useEffectiveUserId } from './viewAs'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import type { RoomDoc } from '../../shared/types'
import { apiFetch } from '../api'
import { useAuth } from '../auth'
import { db } from '../firebase'
import { useUser } from './users'

export type RoomRow = { id: string; data: RoomDoc<Timestamp> }

/** 自分に見えるルーム（参加中と、招待中）を、リアルタイムに取得する。 */
export function useMyRooms(): { rooms: RoomRow[] | null; error: boolean } {
	const userId = useEffectiveUserId()
	const [rooms, setRooms] = useState<RoomRow[] | null>(null)
	const [error, setError] = useState(false)
	useEffect(() => {
		if (!userId) return
		// ★ ルールの都合で、必ず visibleIds の条件を付ける。並べ替えは、画面側で行う（インデックスを増やさないため）
		return onSnapshot(
			query(collection(db, 'teach_rooms'), where('visibleIds', 'array-contains', userId)),
			(snap) => setRooms(snap.docs.map((d) => ({ id: d.id, data: d.data() as RoomDoc<Timestamp> }))),
			() => setError(true)
		)
	}, [userId])
	return { rooms, error }
}

/** 個人のルームの、相手のID */
export const partnerIdOf = (r: Pick<RoomDoc, 'directKey'>, me: string | null): string | null =>
	r.directKey?.split('__').find((id) => id !== me) ?? null

/** 一覧・見出しに出す名前。グループは、グループ名。個人は、相手の名前。 */
export function useRoomTitle(r: Pick<RoomDoc, 'type' | 'name' | 'directKey'>, me: string | null): string {
	const partner = useUser(r.type === 'direct' ? partnerIdOf(r, me) : null)
	return r.type === 'group' ? r.name : (partner?.name ?? '…')
}

export const typeLabel = (t: RoomDoc['type']) => (t === 'group' ? 'グループ' : '個人')

/** 自分の既読より新しい、他の人のメッセージがあるか */
export function isUnread(r: RoomDoc<Timestamp>, me: string | null): boolean {
	if (!me || !r.lastMessageAt || r.lastMessageBy === me || !r.memberIds.includes(me)) return false
	const read = r.lastRead?.[me]
	return !read || r.lastMessageAt.toMillis() > read.toMillis()
}

/** 招待への返事。承認すると、中身を見られるようになる。 */
export const respondToInvite = (roomId: string, accept: boolean) =>
	apiFetch<{ ok: true; status: 'joined' | 'declined' }>(`/api/rooms/${roomId}/respond`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ accept }),
	})

export const startDirectRoom = (partnerId: string) =>
	apiFetch<{ roomId: string; existing: boolean }>('/api/rooms', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ type: 'direct', partnerId }),
	})

export const startGroupRoom = (name: string, inviteeIds: string[]) =>
	apiFetch<{ roomId: string }>('/api/rooms', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ type: 'group', name, inviteeIds }),
	})

/** ボードのカーソルの色。利用者ごとに、決まった色になる（人数が多いと、重なることがある） */
const PALETTE = ['#1e9e8f', '#5b6ee8', '#e8833a', '#c24d9a', '#3c9bd6', '#8a6bd1', '#d4a017', '#4aa35a']
export function colorForUser(userId: string): string {
	let h = 0
	for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0
	return PALETTE[h % PALETTE.length]
}
