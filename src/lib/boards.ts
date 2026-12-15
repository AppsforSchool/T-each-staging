import type { Timestamp } from 'firebase/firestore'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import type { BoardDoc } from '../../shared/types'
import { apiFetch } from '../api'
import { db } from '../firebase'

export type BoardRow = { id: string; data: BoardDoc<Timestamp> }

/**
 * 公開ホワイトボードの一覧（みんなの分。自分の分も含む）を、リアルタイムに取得する。
 * ★ ルールの都合で、必ず visibility == 'public' を付ける。並べ替えは、画面側で行う（インデックスを増やさないため）。
 * kind も指定するのは、将来「メモ」（kind='memo'）を足しても、ここに混ざらないようにするため。
 */
export function usePublicWhiteboards(): { boards: BoardRow[] | null; error: boolean } {
	const [boards, setBoards] = useState<BoardRow[] | null>(null)
	const [error, setError] = useState(false)
	useEffect(
		() =>
			onSnapshot(
				query(collection(db, 'teach_boards'), where('visibility', '==', 'public'), where('kind', '==', 'whiteboard')),
				(snap) => setBoards(snap.docs.map((d) => ({ id: d.id, data: d.data() as BoardDoc<Timestamp> }))),
				() => setError(true)
			),
		[]
	)
	return { boards, error }
}

export const createWhiteboard = (title: string) =>
	apiFetch<{ boardId: string }>('/api/boards', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ title }),
	})

export const renameWhiteboard = (boardId: string, title: string) =>
	apiFetch(`/api/boards/${boardId}/rename`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ title }),
	})
