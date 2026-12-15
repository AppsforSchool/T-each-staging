import { collection, getDocs, orderBy, query, type Timestamp } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { db } from '../firebase'
import { Avatar } from './Avatar'
import { Modal } from './Modal'

type Row = { id: string; name: string; imageUrl?: string; isAdmin: boolean; lastOpenedAt: Date | null }

const fmt = (d: Date) =>
	`${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ` +
	`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

/** 管理者向け：全ユーザーを、no 順に一覧する。右端に、T-eachを最後に開いた日時（teachLastOpenedAt）。押すと、その人のプロフィールを開く。 */
export function UserListModal({ onClose, onOpenProfile }: { onClose: () => void; onOpenProfile: (userId: string) => void }) {
	const [rows, setRows] = useState<Row[] | null>(null)
	const [error, setError] = useState<string | null>(null)

	useEffect(() => {
		getDocs(query(collection(db, 'users_random'), orderBy('no')))
			.then((snap) =>
				setRows(
					snap.docs.map((d) => {
						const x = d.data()
						return {
							id: d.id,
							name: typeof x.name === 'string' && x.name ? x.name : '名前未設定',
							imageUrl: typeof x.imageUrl === 'string' && x.imageUrl ? x.imageUrl : undefined,
							isAdmin: x.isAdmin === true,
							lastOpenedAt: x.teachLastOpenedAt ? (x.teachLastOpenedAt as Timestamp).toDate() : null,
						}
					})
				)
			)
			.catch((e) => setError('ユーザー一覧の取得に失敗しました。\n' + e))
	}, [])

	return (
		<Modal title="ユーザー一覧" onClose={onClose}>
			<div className="user-list-area">
				{error && <p className="error pre">{error}</p>}
				{!error && rows === null && <p>読み込み中...</p>}
				{rows && rows.length === 0 && <p>ユーザーが見つかりません</p>}
				{rows?.map((u) => (
					<div className="member-item" key={u.id} onClick={() => onOpenProfile(u.id)}>
						<div className="member-left">
							<Avatar name={u.name} imageUrl={u.imageUrl} size="small" />
							<span className={`member-name ${u.isAdmin ? 'admin' : ''}`}>{u.name}</span>
						</div>
						<span className="member-last-checked">{u.lastOpenedAt ? fmt(u.lastOpenedAt) : '未確認'}</span>
					</div>
				))}
			</div>
		</Modal>
	)
}
