import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { setApiViewOnly } from '../api'
import { useAuth } from '../auth'

// ★ 管理者が、他のアカウントとして閲覧する（高校見学の「他のアカウントとして閲覧」と同じ考え方）。
//   ・「閲覧中のアカウント」を、ブラウザのタブごと（sessionStorage）に覚える。タブを閉じる・ログアウトすると、元に戻る。
//   ・覚えるのは、「誰が（管理者のID）、誰として（閲覧中のID・名前）」。ログイン中のIDが、覚えている管理者のIDと違えば、無効にする。
//   ・閲覧中は、画面の「見え方（誰の一覧か、どちらが自分の発言か、どこから未読か）」だけを、そのアカウントにする。
//   ・T-eachでは、閲覧のみ。承認・送信・作成などの操作は、できない（画面側でボタンを隠し、通信（api.ts）でも止める）。
//     既読・最終確認日時なども、書き込まない。ボードは、読み取り専用で見え、管理者のカーソルは、他の人に表示されない。

const STORAGE_KEY = 'teachViewAs'

interface Stored {
	adminId: string
	userId: string
	name: string
}

function readStored(): Stored | null {
	try {
		const raw = sessionStorage.getItem(STORAGE_KEY)
		if (!raw) return null
		const p = JSON.parse(raw) as Partial<Stored>
		if (p && typeof p.adminId === 'string' && typeof p.userId === 'string') return { adminId: p.adminId, userId: p.userId, name: typeof p.name === 'string' ? p.name : '' }
	} catch {
		// 読めなければ、閲覧なし
	}
	return null
}

function writeStored(v: Stored | null) {
	try {
		if (v) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(v))
		else sessionStorage.removeItem(STORAGE_KEY)
	} catch {
		// 保存できなくても、この画面の中では有効
	}
}

interface ViewAsValue {
	/** 閲覧中のアカウントのID。閲覧していなければ null。 */
	viewAsUserId: string | null
	viewAsName: string
	/** 他のアカウントとしての閲覧を始める（呼び出す前に、管理者であることを確認しておく。読み取りの権限は、Firestoreのルール・Workerが、管理者だけに許す）。 */
	startViewAs: (userId: string, name: string) => void
	stopViewAs: () => void
}

const Ctx = createContext<ViewAsValue | null>(null)

export function ViewAsProvider({ children }: { children: ReactNode }) {
	const { userId: authUserId, loading } = useAuth()
	const [stored, setStored] = useState<Stored | null>(readStored)

	// ログアウトした、または、別のIDでログインし直したときは、閲覧を解除する（ログイン状態が確定するまでは、何もしない）
	useEffect(() => {
		if (loading || !stored) return
		if (!authUserId || stored.adminId !== authUserId) {
			writeStored(null)
			setStored(null)
		}
	}, [loading, authUserId, stored])

	const startViewAs = useCallback(
		(userId: string, name: string) => {
			if (!authUserId || userId === authUserId) return // 自分自身は、閲覧にしない
			const next: Stored = { adminId: authUserId, userId, name }
			writeStored(next)
			setStored(next)
		},
		[authUserId]
	)
	const stopViewAs = useCallback(() => {
		writeStored(null)
		setStored(null)
	}, [])

	const valid = stored && authUserId && stored.adminId === authUserId ? stored : null
	useEffect(() => {
		setApiViewOnly(!!valid) // 通信の側でも、閲覧中は、操作を止める
		return () => setApiViewOnly(false)
	}, [valid])

	const value = useMemo<ViewAsValue>(
		() => ({ viewAsUserId: valid?.userId ?? null, viewAsName: valid?.name ?? '', startViewAs, stopViewAs }),
		[valid, startViewAs, stopViewAs]
	)
	return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useViewAs(): ViewAsValue {
	const v = useContext(Ctx)
	if (!v) throw new Error('useViewAs は ViewAsProvider の中で使ってください')
	return v
}

/** 画面の「見え方」の基準になる、利用者のID。閲覧中は、閲覧しているアカウント。ふだんは、ログイン中の自分。 */
export function useEffectiveUserId(): string | null {
	const { userId } = useAuth()
	const { viewAsUserId } = useViewAs()
	return viewAsUserId ?? userId
}

/** 閲覧中（＝閲覧のみ。操作はできない）か */
export function useViewOnly(): boolean {
	return useViewAs().viewAsUserId !== null
}
