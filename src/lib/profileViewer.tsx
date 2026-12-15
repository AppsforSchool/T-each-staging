// アカウント（名前・アイコン）を表示する場所から、そのユーザーのプロフィールを開くための仕組み。
//   使い方：どこからでも ProfileViewer.open('ユーザーID')。画面の外側に、<ProfileViewerHost /> を1つだけ置く（App.tsx）。
//   ふつうは、表示したい部分を、<ProfileTap userId="…">…</ProfileTap> で囲むだけでよい（components/ProfileTap.tsx）。
import { type ReactNode, useEffect, useState } from 'react'
import { ProfileModal } from '../components/ProfileModal'

let show: ((userId: string) => void) | null = null

export const ProfileViewer = {
	open(userId: string) {
		show?.(userId)
	},
}

export function ProfileViewerHost(): ReactNode {
	const [userId, setUserId] = useState<string | null>(null)
	useEffect(() => {
		show = setUserId
		return () => {
			show = null
		}
	}, [])
	return userId ? <ProfileModal key={userId} userId={userId} onClose={() => setUserId(null)} /> : null
}
