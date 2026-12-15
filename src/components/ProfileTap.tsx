import type { KeyboardEvent, ReactNode } from 'react'
import { ProfileViewer } from '../lib/profileViewer'

/**
 * アカウント（名前・アイコン）を、押せるようにして、押したら、そのユーザーのプロフィールを開く。
 * 行全体が押せる一覧（押すと別の画面に進む行）の中でも使えるように、押した動きは、外側に伝えない。
 */
export function ProfileTap({ userId, children, className = '' }: { userId: string | null | undefined; children: ReactNode; className?: string }) {
	if (!userId) return <>{children}</>
	const open = () => ProfileViewer.open(userId)
	const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault()
			e.stopPropagation()
			open()
		}
	}
	return (
		<span
			role="button"
			tabIndex={0}
			className={`profile-tap ${className}`}
			onClick={(e) => {
				e.stopPropagation()
				open()
			}}
			onKeyDown={onKey}
		>
			{children}
		</span>
	)
}
