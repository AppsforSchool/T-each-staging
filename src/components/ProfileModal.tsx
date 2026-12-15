import { doc, getDoc, setDoc } from 'firebase/firestore'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../auth'
import { db } from '../firebase'
import { AppDialog } from '../lib/appDialog'
import { hedged } from '../lib/hedged'
import { uploadImageToImgbb } from '../lib/imgbb'
import { refreshUser, useUser } from '../lib/users'
import { useViewOnly } from '../lib/viewAs'
import { Avatar } from './Avatar'
import { Modal } from './Modal'

type Loaded = { name: string; profileText: string; imageUrl: string; isAdmin: boolean }

/**
 * プロフィールのモーダル。自分のものは、誰でも編集できる。管理者は、他の人のものも編集できる。
 * 編集できるのは、アイコン（ImgBB）・ユーザーネーム・ステータスメッセージ（自己紹介）。
 */
export function ProfileModal({ userId, startEdit = false, onClose }: { userId: string; startEdit?: boolean; onClose: () => void }) {
	const { userId: myId } = useAuth()
	const me = useUser(myId)
	const viewOnly = useViewOnly() // 管理者が、他のアカウントとして閲覧している間は、プロフィールも、編集できない
	const canEdit = !viewOnly && (userId === myId || !!me?.isAdmin)

	const [data, setData] = useState<Loaded | null>(null)
	const [loadError, setLoadError] = useState(false)
	const [editing, setEditing] = useState(false)
	const [name, setName] = useState('')
	const [text, setText] = useState('')
	const [file, setFile] = useState<File | null>(null)
	const [preview, setPreview] = useState<string | null>(null)
	const [removed, setRemoved] = useState(false)
	const [busy, setBusy] = useState<string | null>(null)
	const fileInput = useRef<HTMLInputElement>(null)

	// 最新の内容を読む（キャッシュでなく、文書から）
	useEffect(() => {
		let alive = true
		setData(null)
		setLoadError(false)
		hedged(() => getDoc(doc(db, 'users_random', userId)))
			.then((s) => {
				if (!alive) return
				const d = s.data()
				setData({
					name: typeof d?.name === 'string' && d.name ? d.name : '名前未設定',
					profileText: typeof d?.profileText === 'string' ? d.profileText : '',
					imageUrl: typeof d?.imageUrl === 'string' ? d.imageUrl : '',
					isAdmin: d?.isAdmin === true,
				})
			})
			.catch(() => alive && setLoadError(true))
		return () => {
			alive = false
		}
	}, [userId])

	const beginEdit = (d: Loaded) => {
		setEditing(true)
		setName(d.name)
		setText(d.profileText)
		setFile(null)
		setPreview(null)
		setRemoved(false)
	}
	// 「プロフィールを編集」から開かれたときは、読み込み後に、すぐ編集モードにする
	const started = useRef(false)
	useEffect(() => {
		if (startEdit && canEdit && data && !started.current) {
			started.current = true
			beginEdit(data)
		}
	}, [startEdit, canEdit, data])

	const cancel = () => {
		setEditing(false)
		setFile(null)
		setPreview(null)
		setRemoved(false)
	}

	const pickFile = (f: File | undefined) => {
		if (!f) return
		setFile(f)
		setRemoved(false)
		const reader = new FileReader()
		reader.onload = (e) => setPreview(e.target?.result as string)
		reader.readAsDataURL(f)
	}

	const save = async () => {
		if (!data) return
		const newName = name.trim()
		if (!newName) {
			await AppDialog.alert('ユーザーネームを入力してください。')
			return
		}
		try {
			let imageUrl = data.imageUrl
			if (file) {
				setBusy('画像をアップロード中...')
				imageUrl = await uploadImageToImgbb(file)
			} else if (removed) {
				imageUrl = ''
			}
			setBusy('保存中...')
			await setDoc(doc(db, 'users_random', userId), { name: newName, profileText: text.trim(), imageUrl }, { merge: true })
			setData({ ...data, name: newName, profileText: text.trim(), imageUrl })
			refreshUser(userId) // ほかの画面の、名前・アイコンも更新する
			cancel()
			setBusy(null)
			await AppDialog.alert('プロフィールを保存しました。')
		} catch (e) {
			setBusy(null)
			await AppDialog.alert('プロフィールの保存に失敗しました：' + (e as Error).message)
		} finally {
			setBusy(null)
		}
	}

	const shownImage = editing ? (removed ? '' : (preview ?? data?.imageUrl ?? '')) : (data?.imageUrl ?? '')

	return (
		<Modal title="プロフィール" onClose={onClose}>
			{loadError && <p className="error">プロフィールの取得に失敗しました。</p>}
			{!loadError && !data && <p className="muted">取得中...</p>}

			{data && (
				<div className="profile-area">
					<div className={`profile-avatar-wrap ${editing && canEdit ? 'editable' : ''}`}>
						<div
							className="profile-avatar-holder"
							onClick={() => editing && canEdit && fileInput.current?.click()}
							role={editing ? 'button' : undefined}
						>
							<Avatar name={editing ? name : data.name} imageUrl={shownImage || undefined} size="large" />
						</div>
						<input
							ref={fileInput}
							type="file"
							accept="image/*"
							className="visually-hidden-input"
							onChange={(e) => pickFile(e.target.files?.[0])}
						/>
						{editing && shownImage && (
							<button
								className="profile-avatar-remove"
								onClick={() => {
									setFile(null)
									setPreview(null)
									setRemoved(true)
									if (fileInput.current) fileInput.current.value = ''
								}}
							>
								画像を削除
							</button>
						)}
					</div>

					{editing ? (
						<input className="profile-name-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="ユーザーネーム" />
					) : (
						<p className={`profile-name ${data.isAdmin ? 'admin' : ''}`}>{data.name}</p>
					)}

					<p className="profile-label">ステータスメッセージ</p>
					{editing ? (
						<textarea className="profile-text-edit" value={text} onChange={(e) => setText(e.target.value)} placeholder="自己紹介を入力してください" />
					) : (
						<div className="profile-text">{data.profileText || 'ステータスメッセージはありません。'}</div>
					)}

					{canEdit && (
						<div className="profile-edit-button-row">
							{editing && (
								<button className="profile-cancel-button" onClick={cancel} disabled={!!busy}>
									キャンセル
								</button>
							)}
							<button className="profile-edit-button" disabled={!!busy} onClick={() => (editing ? save() : beginEdit(data))}>
								{busy ?? (editing ? 'プロフィールを保存' : 'プロフィールを編集')}
							</button>
						</div>
					)}
				</div>
			)}
		</Modal>
	)
}
